// Pure helpers of the public page (no DOM access), so they can be unit-tested in Node.
// Times arrive from the server as ISO UTC instants; here they are shown in a given IANA time zone.
(function (root) {
  'use strict';

  var MONTHS = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

  function parts(iso, timeZone) {
    var out = {};
    new Intl.DateTimeFormat('en-GB', {
      timeZone: timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(new Date(iso))
      .forEach(function (p) {
        out[p.type] = p.value;
      });
    return out;
  }

  /** Whether the value is a string holding a real point in time. */
  function isInstant(value) {
    return typeof value === 'string' && value !== '' && !isNaN(Date.parse(value));
  }

  /** parts(), or null when the instant or the zone is not usable (the caller then keeps the server's text). */
  function safeParts(iso, timeZone) {
    if (!isInstant(iso)) return null;
    try {
      return parts(iso, timeZone);
    } catch (error) {
      return null;
    }
  }

  /** "2026-10-03" for the calendar day of the instant in the zone, or null without a usable instant. */
  function dayKey(iso, timeZone) {
    var p = safeParts(iso, timeZone);
    return p ? p.year + '-' + p.month + '-' + p.day : null;
  }

  /** "21:00" (24 hours), or null when it cannot be computed. */
  function formatTime(iso, timeZone) {
    var p = safeParts(iso, timeZone);
    return p ? p.hour + ':' + p.minute : null;
  }

  /** "11 Oct · 14:00", or null when it cannot be computed. */
  function formatShort(iso, timeZone) {
    var p = safeParts(iso, timeZone);
    return p ? p.day + ' ' + MONTHS[Number(p.month) - 1] + ' · ' + p.hour + ':' + p.minute : null;
  }

  /** Milliseconds until the earliest of these instants that is still in the future, or null if none is. */
  function msUntilNextBoundary(isos, nowMs) {
    var best = null;
    isos.forEach(function (iso) {
      if (!isInstant(iso)) return;
      var delta = Date.parse(iso) - nowMs;
      if (delta > 0 && (best === null || delta < best)) best = delta;
    });
    return best;
  }

  /** "sábado, 03 de octubre" for a "YYYY-MM-DD" key, or "Sin fecha". */
  function dayLabel(key) {
    if (!key) return 'Sin fecha';
    return new Intl.DateTimeFormat('es', { weekday: 'long', day: '2-digit', month: 'long', timeZone: 'UTC' }).format(
      new Date(key + 'T00:00:00Z'),
    );
  }

  /**
   * Where a new day heading starts in a chronological list of instants (null = unscheduled, kept last).
   * Returns [{ index, key, label }]: the heading goes before the item at `index`.
   */
  function groupDays(isos, timeZone) {
    var groups = [];
    var previous;
    isos.forEach(function (iso, index) {
      var key = dayKey(iso, timeZone);
      if (index === 0 || key !== previous) groups.push({ index: index, key: key, label: dayLabel(key) });
      previous = key;
    });
    return groups;
  }

  /** How far the server clock is ahead of this visitor's clock (0 when the server time is unusable). */
  function clockOffset(serverIso, clientNowMs) {
    return isInstant(serverIso) ? Date.parse(serverIso) - clientNowMs : 0;
  }

  /** "23 min" / "1 h 05 min" since an instant, never negative; empty when the instant is unusable. */
  function elapsedText(startIso, nowMs) {
    if (!isInstant(startIso) || typeof nowMs !== 'number' || !isFinite(nowMs)) return '';
    var minutes = Math.max(0, Math.floor((nowMs - Date.parse(startIso)) / 60000));
    if (minutes < 60) return minutes + ' min';
    var rest = minutes % 60;
    return Math.floor(minutes / 60) + ' h ' + (rest < 10 ? '0' : '') + rest + ' min';
  }

  /**
   * Whether a live refresh may keep the existing player node. Panels are described as
   * { frames: how many players, frameIsDirectChild, embed: the player's embed URL }.
   * Only one direct player in each, with the same embed URL, is safe to keep; anything else replaces the panel.
   */
  function streamPatchMode(oldPanel, nextPanel) {
    if (!oldPanel || !nextPanel) return 'replace';
    if (oldPanel.frames !== 1 || nextPanel.frames !== 1) return 'replace';
    if (!oldPanel.frameIsDirectChild || !nextPanel.frameIsDirectChild) return 'replace';
    if (!oldPanel.embed || oldPanel.embed !== nextPanel.embed) return 'replace';
    return 'keep';
  }

  var PANEL_KEYS = ['partidos', 'envivo', 'posiciones', 'playoffs', 'reglas'];
  // Panels that only some pages have (the previa while it is published, the registered players while the tournament
  // takes registrations): both sides must agree on each of them.
  var OPTIONAL_PANEL_KEYS = ['inscritos', 'previa'];

  /**
   * Whether a refreshed fragment can be patched region by region into the current page. Both must have the
   * hero, tab bar, main, the server-time stamp and exactly the same set of panels; if the new fragment lacks
   * any of them, the caller replaces everything instead of patching a half-empty page.
   * A page is described as { main, hero, tabsBar, serverNow: booleans, panels: [data-panel keys] }.
   */
  function canPatchRegions(oldPage, nextPage) {
    if (!oldPage || !nextPage) return false;
    var regions = ['main', 'hero', 'tabsBar', 'serverNow'];
    for (var i = 0; i < regions.length; i++) {
      if (!oldPage[regions[i]] || !nextPage[regions[i]]) return false;
    }
    var optional = 0;
    for (var j = 0; j < OPTIONAL_PANEL_KEYS.length; j++) {
      var inOld = oldPage.panels.indexOf(OPTIONAL_PANEL_KEYS[j]) >= 0;
      if (inOld !== nextPage.panels.indexOf(OPTIONAL_PANEL_KEYS[j]) >= 0) return false;
      if (inOld) optional++;
    }
    var expected = PANEL_KEYS.length + optional;
    return PANEL_KEYS.every(function (key) {
      return oldPage.panels.indexOf(key) >= 0 && nextPage.panels.indexOf(key) >= 0;
    }) && oldPage.panels.length === expected && nextPage.panels.length === expected;
  }

  // ---- Previa: free players -----------------------------------------------------------------------

  /** Lower case without accents, so "alvaro" finds "Álvaro" and "nandu" finds "Ñandú". */
  function fold(text) {
    var s = String(text == null ? '' : text);
    if (s.normalize) s = s.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    return s.toLowerCase();
  }

  /**
   * Which free-player rows to show and in what order: indexes into `rows` ({ name, mmr, roles }). Filters by
   * role ("" = all) and by a name search, sorts by MMR (highest first) or by name. Nothing is ever cut into
   * pages: every row that matches is returned.
   */
  function previaOrder(rows, view) {
    var q = fold(view.q).trim();
    var role = view.role ? Number(view.role) : 0;
    var picked = [];
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (role && row.roles.indexOf(role) < 0) continue;
      if (q && fold(row.name).indexOf(q) < 0) continue;
      picked.push(i);
    }
    var byName = function (a, b) {
      var x = fold(rows[a].name);
      var y = fold(rows[b].name);
      return x < y ? -1 : x > y ? 1 : a - b;
    };
    picked.sort(view.sort === 'nombre' ? byName : function (a, b) {
      return rows[b].mmr - rows[a].mmr || byName(a, b);
    });
    return picked;
  }

  // ---- Live updates -----------------------------------------------------------------------------

  var CLOSED = 2; // EventSource.CLOSED
  var BACKOFF_BASE_MS = 1000;
  var BACKOFF_CAP_MS = 30000;
  var REFRESH_JITTER_MS = 500;

  /** Reconnect delay: exponential from 1 s, capped at 30 s, with "equal jitter" (half fixed, half random). */
  function backoffDelay(attempt, random) {
    var step = Math.min(BACKOFF_CAP_MS, BACKOFF_BASE_MS * Math.pow(2, attempt));
    return Math.round(step / 2 + (random() * step) / 2);
  }

  /**
   * Keeps a page in sync with the server. All browser access is injected (`deps`), so it runs under test:
   * connect(url) -> EventSource-like, fetchFragment() -> Promise<html|null>, swap(html), setLive(bool),
   * setTimeout/clearTimeout, random().
   * - "change" events schedule one refresh after a random 0-500 ms, so a crowd of visitors does not
   *   fetch in the same instant; bursts collapse into one fetch and fetches never overlap.
   * - When the browser gives up on the connection (an HTTP error closes an EventSource for good), it is
   *   reopened by hand with capped exponential backoff. While the browser is still retrying, it is left alone.
   * - A reconnect refreshes once, in case changes were missed while disconnected.
   */
  // ---- Welcome banner: shown once per visit ------------------------------------------------------
  // "Seen" lives in sessionStorage under a key made of the banner id and version, so an updated banner shows
  // again. Storage can be missing or blocked (private windows, embedded frames): then a plain object that lives
  // as long as the page keeps it to once per page load. The object is always consulted, so it also guards the
  // case where the storage accepted nothing.

  /** The storage key of a banner, or null when the id or version is not a whole number (they come from attributes). */
  function bannerKey(id, version) {
    var digits = /^\d+$/;
    if (!digits.test(String(id === null || id === undefined ? '' : id))) return null;
    if (!digits.test(String(version === null || version === undefined ? '' : version))) return null;
    return 'promo-banner:' + id + ':' + version;
  }

  function bannerSeen(storage, key, memory) {
    if (memory && memory[key]) return true;
    try {
      return !!storage && storage.getItem(key) === '1';
    } catch (error) {
      return false;
    }
  }

  function markBannerSeen(storage, key, memory) {
    if (memory) memory[key] = true;
    try {
      if (storage) storage.setItem(key, '1');
    } catch (error) {
      /* the in-memory mark above still holds for this page load */
    }
  }

  function createLive(deps) {
    var source = null;
    var attempt = 0;
    var connectedBefore = false;
    var stopped = false;
    var refreshTimer = null;
    var reconnectTimer = null;
    var fetching = false;
    var again = false;

    function refresh() {
      if (fetching) {
        again = true;
        return;
      }
      fetching = true;
      Promise.resolve()
        .then(function () {
          return deps.fetchFragment();
        })
        .then(function (html) {
          if (html && !stopped) deps.swap(html);
        })
        .catch(function () {
          /* offline or restarting: the next event or reconnect retries */
        })
        .then(function () {
          fetching = false;
          if (again && !stopped) {
            again = false;
            refresh();
          }
        });
    }

    function schedule() {
      if (refreshTimer !== null || stopped) return;
      refreshTimer = deps.setTimeout(function () {
        refreshTimer = null;
        refresh();
      }, Math.floor(deps.random() * REFRESH_JITTER_MS));
    }

    function open() {
      reconnectTimer = null;
      if (stopped) return;
      var current = deps.connect(deps.eventsUrl);
      source = current;
      current.addEventListener('hello', function () {
        attempt = 0;
        deps.setLive(true);
        if (connectedBefore) schedule();
        connectedBefore = true;
      });
      current.addEventListener('change', schedule);
      current.onerror = function () {
        deps.setLive(false);
        if (current.readyState === CLOSED && !stopped) {
          current.close();
          reconnectTimer = deps.setTimeout(open, backoffDelay(attempt++, deps.random));
        }
      };
    }

    function close() {
      stopped = true;
      if (refreshTimer !== null) deps.clearTimeout(refreshTimer);
      if (reconnectTimer !== null) deps.clearTimeout(reconnectTimer);
      refreshTimer = reconnectTimer = null;
      if (source) source.close();
    }

    // A slot started or ended: fetch the fragment again so "En juego" / "Siguiente" are recomputed by the server.
    return { open: open, close: close, refreshSoon: schedule };
  }

  root.SiteCore = {
    dayKey: dayKey,
    formatTime: formatTime,
    formatShort: formatShort,
    dayLabel: dayLabel,
    groupDays: groupDays,
    isInstant: isInstant,
    msUntilNextBoundary: msUntilNextBoundary,
    clockOffset: clockOffset,
    elapsedText: elapsedText,
    canPatchRegions: canPatchRegions,
    previaOrder: previaOrder,
    streamPatchMode: streamPatchMode,
    backoffDelay: backoffDelay,
    createLive: createLive,
    bannerKey: bannerKey,
    bannerSeen: bannerSeen,
    markBannerSeen: markBannerSeen,
  };
})(typeof window !== 'undefined' ? window : globalThis);
