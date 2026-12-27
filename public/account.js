// The public page is the same for everybody. This asks the players' area who is looking and, for a player who is signed
// in, puts their name on «Mi cuenta» and their own registration where the box invites to register.
// Inside Google Sites the session cookie does not travel, so there the page simply stays general.
(function () {
  var link = document.getElementById('account');
  var app = document.getElementById('app');
  if (!link || !app || !window.fetch) return;
  var label = link.querySelector('span');
  var general = label.textContent;
  /** The last answer and the tournament it was about; null until one arrives. */
  var known = null;
  /** What the own box on the page was built from. */
  var placed = null;
  var asked = 0;

  function generalBox() {
    return app.querySelector('.join:not([data-own])');
  }
  function shownTournament() {
    var box = generalBox();
    return box ? box.getAttribute('data-join') : '';
  }

  function show() {
    var name = known && known.name;
    label.textContent = name || general;
    if (name) link.setAttribute('aria-label', general + ', ' + name);
    else link.removeAttribute('aria-label');

    var box = generalBox();
    var mine = !!box && !!known && !!known.join && known.slug === shownTournament();
    var own = app.querySelector('[data-own]');
    // An answer that changes nothing leaves the box, and the keyboard focus it may hold, where they are.
    if (own && !(mine && placed === known.join)) {
      own.remove();
      own = null;
    }
    // The general box is only hidden: it still tells site.js when registrations close, and comes back when needed.
    if (box) {
      box.hidden = mine;
      if (mine && !own) {
        box.insertAdjacentHTML('afterend', known.join);
        placed = known.join;
      }
    }
    Array.prototype.forEach.call(app.querySelectorAll('[data-before-joining]'), function (note) {
      note.hidden = mine;
    });
  }

  function ask() {
    var turn = (asked += 1);
    var slug = shownTournament();
    fetch('/cuenta/yo?torneo=' + encodeURIComponent(slug), { headers: { Accept: 'application/json' }, cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (answer) {
        if (turn !== asked) return;
        known = { name: answer.name, join: answer.join, slug: slug };
        show();
      })
      .catch(function () {
        /* keep what is shown */
      });
  }

  // Signing in and out happens in another tab: look again on the way back.
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible') ask();
  });
  window.addEventListener('pageshow', function (event) {
    if (event.persisted) ask();
  });

  /** Called by site.js inside each live refresh, which brings the general page back. */
  window.Account = {
    refresh: function () {
      show();
      // A decided payment is one of the reasons for a refresh. Only a visitor known to have no session has nothing to ask.
      if (!known || known.name) ask();
    },
  };
  ask();
})();
