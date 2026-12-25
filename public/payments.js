// Progressive enhancements of the payment screens (/admin/pagos). Every one of them works without this file.
(function () {
  document.documentElement.classList.add('js');
  // Forms on their way to the server, and how to let each one be sent again.
  var sent = [];

  // A dialog the server sent open becomes a real modal; the links that close one stay on the page.
  document.querySelectorAll('dialog.confirm-modal[open]').forEach(function (dialog) {
    if (typeof dialog.showModal !== 'function') return;
    dialog.close();
    dialog.showModal();
  });
  document.addEventListener('click', function (event) {
    if (event.target.closest('a[data-confirm-cancel]')) event.preventDefault();
  });

  // «Rechazar»: a reason that says the money never arrived answers the question, until the admin answers it.
  document.addEventListener('change', function (event) {
    if (event.target.name !== 'arrived') return;
    var question = event.target.closest('fieldset');
    question.setAttribute('data-answered', '');
    // Comes back answered if the server finds something else wrong.
    var answered = question.querySelector('[name="answered"]');
    if (answered) answered.value = '1';
  });
  document.addEventListener('input', function (event) {
    if (event.target.name !== 'reason' || !event.target.form) return;
    var question = event.target.form.querySelector('[data-not-arrived]:not([data-answered])');
    if (!question) return;
    var missed = new RegExp(question.getAttribute('data-not-arrived'), 'i').test(event.target.value);
    question.querySelectorAll('input[type="radio"]').forEach(function (radio) {
      radio.checked = missed ? radio.value === 'no' : radio.defaultChecked;
    });
  });

  // The answer waits for the email to the player: pressing again meanwhile would only say that somebody already decided.
  document.addEventListener('submit', function (event) {
    var form = event.target;
    var button = event.submitter;
    if (event.defaultPrevented || ((button && button.formMethod) || form.method) !== 'post') return;
    if (sent.some(function (one) { return one.form === form; })) {
      event.preventDefault();
      return;
    }
    if (button) {
      button.classList.add('is-busy');
      button.setAttribute('aria-busy', 'true');
    }
    var entry = {
      form: form,
      free: function () {
        window.clearTimeout(lost);
        sent.splice(sent.indexOf(entry), 1);
        if (!button) return;
        button.classList.remove('is-busy');
        button.removeAttribute('aria-busy');
      },
    };
    sent.push(entry);
    // A request that got lost must not leave the form useless.
    var lost = window.setTimeout(entry.free, 30000);
  });
  // Nor must coming back to the page as it was left.
  window.addEventListener('pageshow', function (event) {
    if (event.persisted) sent.slice().forEach(function (one) { one.free(); });
  });

  // «Pedir corrección»: each reason writes its message.
  document.querySelectorAll('input[data-message]').forEach(function (radio) {
    radio.addEventListener('change', function () {
      var box = radio.form.querySelector('textarea');
      box.value = radio.getAttribute('data-message');
      box.removeAttribute('aria-invalid');
    });
  });
})();

// The screenshot viewer: zoom and rotate.
(function () {
  var stage = document.querySelector('.viewer .stage');
  var tools = document.querySelector('[data-tools]');
  if (!stage || !tools) return;
  var boxes = Array.prototype.slice.call(stage.querySelectorAll('.turn'));
  if (!boxes.length) return;
  var zoom = 1;
  var turn = 0;

  function layout() {
    var sideways = turn % 180 !== 0;
    boxes.forEach(function (box) {
      var img = box.querySelector('img');
      var width = img.naturalWidth;
      var height = img.naturalHeight;
      if (!width) return;
      var caption = box.parentElement.querySelector('figcaption');
      var around = (caption ? caption.offsetHeight + 8 : 0) + 48;
      var room = (stage.clientWidth - 8 - (boxes.length - 1) * 16) / boxes.length;
      // The names over two screenshots must not make either wider than its picture.
      if (caption) caption.style.maxWidth = Math.min(270, room) + 'px';
      var scale = Math.min(1.3, room / (sideways ? height : width), (stage.clientHeight - around) / (sideways ? width : height)) * zoom;
      box.classList.add('sized');
      box.style.width = (sideways ? height : width) * scale + 'px';
      box.style.height = (sideways ? width : height) * scale + 'px';
      img.style.width = width * scale + 'px';
      img.style.height = height * scale + 'px';
      img.style.transform = 'translate(-50%,-50%) rotate(' + turn + 'deg)';
    });
    tools.querySelector('output').textContent = Math.round(zoom * 100) + ' %';
  }

  tools.hidden = false;
  tools.addEventListener('click', function (event) {
    var button = event.target.closest('[data-tool]');
    if (!button) return;
    var tool = button.getAttribute('data-tool');
    if (tool === 'in') zoom = Math.min(3, zoom + 0.25);
    if (tool === 'out') zoom = Math.max(0.5, zoom - 0.25);
    if (tool === 'rotate') turn = (turn + 90) % 360;
    layout();
  });
  boxes.forEach(function (box) {
    var img = box.querySelector('img');
    if (img.complete) layout();
    else img.addEventListener('load', layout);
  });
  window.addEventListener('resize', layout);
})();

// The inbox: filters apply at once, a click opens the request beside the queue, and new payments arrive on their own.
(function () {
  var list = document.querySelector('[data-live="list"]');
  if (!list || !window.fetch || !window.DOMParser) return;
  var filters = document.querySelector('[data-filters]');
  // Too narrow for the open payment to sit beside the queue.
  var narrow = window.matchMedia('(max-width:1100px)');
  var selected = openIn(list);
  var asked = 0;
  // Something changed while the admin was busy: asked for when they end.
  var late = false;

  function openIn(region) {
    var row = region.querySelector('.req[aria-current="true"]');
    return row ? row.getAttribute('data-id') : null;
  }

  // What the admin is deciding about: which payment, and as it was sent.
  function deciding(region) {
    var seen = region.querySelector('#detail [name="seen"]');
    return openIn(region) + ' ' + (seen ? seen.value : '');
  }

  // A dialog is open, or a decision is on its way: what changed is what the admin just did, and the next page tells it.
  function busy() {
    return Boolean(list.querySelector('dialog[open]') || list.querySelector('.is-busy'));
  }

  // The open payment takes the height that is free under the head of the page, so its buttons are always in sight.
  function fit() {
    var box = list.querySelector('.inbox');
    if (box) document.documentElement.style.setProperty('--above', Math.max(16, box.getBoundingClientRect().top) + 'px');
  }

  function later() {
    late = true;
    // A dialog tells when it closes; a decision whose answer got lost does not.
    if (list.querySelector('.is-busy')) window.setTimeout(catchUp, 5000);
  }

  function catchUp() {
    if (!late) return;
    late = false;
    refresh(true);
  }

  function address() {
    var params = new URLSearchParams(new FormData(filters));
    if (selected) params.set('ver', selected);
    return '/admin/pagos?' + params.toString();
  }

  function waitingIds(root) {
    return Array.prototype.map.call(root.querySelectorAll('[data-waiting]'), function (item) {
      return item.getAttribute('data-waiting');
    });
  }

  // The dialogs and confirm buttons drawn by admin.js only exist for the first page: wire the fresh ones here.
  function refresh(announce) {
    if (busy()) {
      later();
      return;
    }
    var turn = ++asked;
    var url = address();
    fetch(url, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'text/html' } })
      .then(function (res) {
        if (res.redirected && res.url.indexOf('/admin/login') !== -1) window.location.reload();
        return res.ok ? res.text() : null;
      })
      .then(function (html) {
        if (!html || turn !== asked) return;
        if (busy()) {
          later();
          return;
        }
        var doc = new DOMParser().parseFromString(html, 'text/html');
        var before = waitingIds(document);
        var fresh = doc.querySelector('[data-live="list"]');
        // Another payment must not take the place of the open one while the admin is about to press a button.
        // The one they asked for (`selected`) may.
        var hold = announce && !narrow.matches && openIn(list) !== null && selected === openIn(list) && Boolean(fresh) && deciding(fresh) !== deciding(list);
        if (hold) holdOpen();
        // The same payment drawn again stays where it was being read.
        var pane = list.querySelector('#detail');
        var read = pane && fresh && openIn(fresh) === openIn(list) ? pane.scrollTop : 0;
        // Drawing the queue again must not send the keyboard back to the top of the page.
        var row = list.contains(document.activeElement) ? document.activeElement.closest('.req') : null;
        var held = row ? row.getAttribute('data-id') : null;
        ['head', 'tabs', 'list', 'waiting'].forEach(function (name) {
          if (hold && name === 'list') return;
          var current = document.querySelector('[data-live="' + name + '"]');
          var next = doc.querySelector('[data-live="' + name + '"]');
          if (current && next) current.innerHTML = next.innerHTML;
        });
        pane = list.querySelector('#detail');
        if (pane && !hold) pane.scrollTop = read;
        row = held && !hold ? list.querySelector('.req[data-id="' + held + '"]') : null;
        if (row) row.focus({ preventScroll: true });
        fit();
        var badge = doc.querySelector('[data-live-nav="pagos"]');
        var nav = document.querySelector('[data-live-nav="pagos"]');
        if (badge && nav) nav.innerHTML = badge.innerHTML;
        if (!hold) {
          selected = openIn(list);
          window.history.replaceState(null, '', url);
        }
        if (announce) {
          waitingIds(document).forEach(function (id) {
            if (before.indexOf(id) === -1) arrived(id);
          });
        }
      })
      .catch(function () {});
  }

  function holdOpen() {
    var detail = list.querySelector('#detail');
    if (detail.inert) return;
    detail.inert = true;
    var notice = document.createElement('p');
    notice.className = 'note moved';
    notice.setAttribute('role', 'status');
    var button = document.createElement('button');
    button.type = 'button';
    button.className = 'btn sm';
    button.textContent = 'Actualizar';
    button.addEventListener('click', function () {
      refresh(false);
    });
    notice.append('Este pago cambió mientras lo mirabas. ', button);
    list.prepend(notice);
  }

  function arrived(id) {
    var item = document.querySelector('[data-waiting="' + id + '"]');
    var row = list.querySelector('.req[data-id="' + id + '"]');
    if (row) {
      row.parentElement.classList.add('fresh');
      var tag = document.createElement('span');
      tag.className = 'pill next';
      tag.textContent = 'Nuevo';
      row.querySelector('b').after(tag);
    }
    var old = document.querySelector('.toast.arrived');
    if (old) old.remove();
    var toast = document.createElement('div');
    toast.className = 'toast arrived';
    toast.setAttribute('role', 'status');
    var text = document.createElement('span');
    var name = document.createElement('b');
    name.textContent = item.getAttribute('data-name');
    text.append(name, ' envió su pago');
    var see = document.createElement('a');
    see.className = 'btn sm pri';
    see.href = '/admin/pagos/' + id;
    see.textContent = 'Ver';
    toast.append(text, see);
    document.querySelector('main').append(toast);
    see.addEventListener('click', function (event) {
      var target = list.querySelector('.req[data-id="' + id + '"]');
      if (narrow.matches || !target) return;
      event.preventDefault();
      toast.remove();
      open(id);
    });
  }

  function open(id) {
    selected = id;
    refresh(false);
  }

  list.addEventListener('click', function (event) {
    var trigger = event.target.closest('[data-confirm-open]');
    if (trigger) {
      var dialog = document.getElementById(trigger.getAttribute('data-confirm-open'));
      if (dialog && typeof dialog.showModal === 'function') {
        event.preventDefault();
        if (!dialog.open) dialog.showModal();
      }
      return;
    }
    var cancel = event.target.closest('[data-confirm-cancel]');
    if (cancel) {
      cancel.closest('dialog').close();
      return;
    }
    var row = event.target.closest('.req');
    // Without room beside the queue the request opens in its own page, as does a click meant for a new tab.
    if (!row || narrow.matches || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    open(row.getAttribute('data-id'));
  });

  // `close` does not bubble.
  list.addEventListener(
    'close',
    catchUp,
    true,
  );

  fit();
  window.addEventListener('scroll', fit, { passive: true });
  window.addEventListener('resize', fit);

  var typing;
  filters.addEventListener('input', function (event) {
    selected = null;
    window.clearTimeout(typing);
    typing = window.setTimeout(function () {
      // Another tournament changes the whole page, head and counts included.
      refresh(false);
    }, event.target.type === 'search' ? 250 : 0);
  });
  filters.addEventListener('submit', function (event) {
    event.preventDefault();
    refresh(false);
  });

  if (window.EventSource) {
    var source;
    var retry;
    var connected = false;
    var connect = function () {
      source = new EventSource('/admin/pagos/eventos');
      // `hello` arrives on every (re)connect; what changed while disconnected was missed.
      source.addEventListener('hello', function () {
        if (connected) refresh(true);
        connected = true;
      });
      source.addEventListener('change', function () {
        refresh(true);
      });
      // The browser retries a lost connection, but gives up on one refused with an error, as while the app restarts.
      source.addEventListener('error', function () {
        if (source.readyState === 2) retry = window.setTimeout(connect, 5000);
      });
    };
    connect();
    window.addEventListener('pagehide', function () {
      window.clearTimeout(retry);
      source.close();
    });
    // Brought back by the browser as it was left.
    window.addEventListener('pageshow', function (event) {
      if (!event.persisted) return;
      connect();
      refresh(false);
    });
  }
})();

// Registering by hand: the list filters as you type and the summary follows the choices.
(function () {
  var form = document.querySelector('form.manual');
  if (!form) return;
  var search = document.getElementById('search');
  var rows = Array.prototype.slice.call(form.querySelectorAll('.results li[data-search]'));
  var none = form.querySelector('.results li.none');
  var who = form.querySelector('[data-sum="who"]');
  var data = form.querySelector('[data-sum="data"]');
  var replaces = form.querySelector('[data-sum="replaces"]');
  var question = form.querySelector('[data-sum="arrived"]');
  // Whose payment the answer is about: only another player starts the question over.
  var first = form.querySelector('.results input:checked');
  var about = first ? first.value : null;
  var submit = form.querySelector('.sum button[type="submit"]');
  var fresh = document.getElementById('p-new');
  var plain = function (text) {
    return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
  };

  function summary() {
    var chosen = form.querySelector('.results input:checked');
    var name = fresh.checked ? form.elements.name.value.trim() : chosen ? chosen.getAttribute('data-name') : '';
    who.textContent = name || (fresh.checked ? 'Nuevo jugador' : 'Elige un jugador');
    submit.textContent = name ? 'Inscribir a ' + name : 'Inscribir jugador';
    var mmr = fresh.checked ? form.elements.mmr.value : '';
    if (chosen) data.innerHTML = chosen.closest('li').querySelector('.row-mmr').innerHTML;
    else data.textContent = fresh.checked ? (mmr === '' ? 'Falta el MMR' : Number(mmr).toLocaleString('es-PE') + ' MMR') : '';
    var text = chosen ? chosen.getAttribute('data-replaces') : '';
    replaces.textContent = text;
    replaces.hidden = !text;
    var asks = chosen ? chosen.getAttribute('data-arrived') : null;
    if (chosen && chosen.value !== about) {
      about = chosen.value;
      question.querySelectorAll('input').forEach(function (radio) {
        radio.checked = radio.value === (asks || 'si');
      });
    }
    question.hidden = !asks;
  }

  search.addEventListener('input', function () {
    var words = plain(search.value).trim().split(/\s+/);
    var shown = 0;
    rows.forEach(function (row) {
      var text = plain(row.getAttribute('data-search'));
      var match = words.every(function (word) {
        return text.indexOf(word) !== -1;
      });
      row.hidden = !match;
      // Whoever is out of sight is not the one being registered.
      if (!match) row.querySelector('input').checked = false;
      else shown += 1;
    });
    none.hidden = shown > 0;
    summary();
  });
  // Enter in the search box only filters.
  search.addEventListener('keydown', function (event) {
    if (event.key === 'Enter') event.preventDefault();
  });
  form.addEventListener('input', summary);
  form.addEventListener('change', function (event) {
    if (event.target.name !== 'method') return;
    var option = event.target.selectedOptions[0];
    form.querySelector('[data-currency-mark]').textContent = option.getAttribute('data-currency');
    form.elements.amount.value = option.getAttribute('data-fee');
  });
})();
