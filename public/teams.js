// Equipos: moving players with clicks and the team dialogs. The server renders the board; after every change this
// sends its form and draws the board of the page that comes back. The emblem, image and batch save live in admin.js.
(function () {
  var board = document.querySelector('[data-board]');
  if (!board) return;
  var indicator = document.querySelector('[data-saved]');
  var message = document.querySelector('[data-board-message]');
  var selected = null; // id of the bench player waiting for a place
  var target = null; // { id, name, room } of the team the pick dialog fills
  var role = '0';
  var busy = false;
  board.classList.add('js');
  if (indicator) indicator.hidden = false;
  document.querySelectorAll('[data-edit-later]').forEach(function (button) { button.hidden = false; });

  var messageTimer = null;
  /** Floats over the page, so the board does not jump between two clicks. Good news leaves on its own. */
  function say(text, kind) {
    clearTimeout(messageTimer);
    message.hidden = !text;
    message.className = 'toast tm-toast ' + (kind || '');
    message.textContent = text || '';
    message.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    if (kind === 'ok') messageTimer = setTimeout(function () { say(''); }, 5000);
  }

  function saved(text, kind) {
    if (!indicator) return;
    indicator.textContent = text;
    indicator.className = 'draft-saved' + (kind ? ' ' + kind : '');
  }

  function moveOf(playerId) {
    return board.querySelector('select[name="team:' + playerId + '"]');
  }

  // ---------- Selecting a bench player ----------

  function paintSelection() {
    var chosen = null;
    board.querySelectorAll('[data-sel]').forEach(function (button) {
      var on = button.getAttribute('data-sel') === selected;
      button.disabled = false;
      button.setAttribute('aria-pressed', String(on));
      if (on) chosen = button.getAttribute('data-name');
    });
    if (!chosen) selected = null;
    board.querySelectorAll('[data-add]').forEach(function (button) {
      button.classList.toggle('target', Boolean(chosen));
      button.textContent = chosen ? 'Colocar a ' + chosen + ' aquí' : '＋ Añadir jugador';
    });
    var help = board.querySelector('[data-bench-help]');
    if (!help) return;
    if (!help.hasAttribute('data-default')) help.setAttribute('data-default', help.textContent);
    help.textContent = chosen ? 'Ahora elige el puesto de ' + chosen + '.' : help.getAttribute('data-default');
  }

  // ---------- Saving and redrawing ----------

  /** Draws the board and the header of a freshly rendered Equipos page. */
  function draw(page) {
    var next = page.querySelector('[data-board]');
    board.innerHTML = next.innerHTML;
    document.querySelector('.head .sub').innerHTML = page.querySelector('.head .sub').innerHTML;
    // The captain text follows the captain mark: keep the team dialogs in step, or their save would send an old one.
    page.querySelectorAll('.team-dialog [data-team-row]').forEach(function (row) {
      var id = row.getAttribute('data-team-id');
      var from = row.querySelector('input[name="captain"]');
      var input = document.querySelector('input[name="captain"][form="team-' + id + '"]');
      if (!input || (input.value !== input.defaultValue && !from.readOnly)) return;
      input.value = input.defaultValue = from.value;
      input.readOnly = from.readOnly;
      input.parentElement.querySelector('[data-captain-hint]').hidden = !from.readOnly;
    });
    paintSelection();
  }

  function request(url, options) {
    return fetch(url, options).then(function (response) {
      return response.text().then(function (text) {
        var page = new DOMParser().parseFromString(text, 'text/html');
        if (!response.ok || !page.querySelector('[data-board]')) throw new Error('unexpected page');
        return page;
      });
    });
  }

  function submit() {
    if (busy) return;
    busy = true;
    board.setAttribute('aria-busy', 'true');
    saved('Guardando…', 'busy');
    say('');
    var data = new URLSearchParams(new FormData(board));
    request(board.action, { method: 'POST', body: data, credentials: 'same-origin' })
      .then(function (page) {
        var flash = page.querySelector('main > .flash');
        var failed = flash && flash.classList.contains('error');
        draw(page);
        saved(failed ? 'Sin guardar' : 'Guardado', failed ? 'err' : '');
        if (flash) say(flash.textContent, failed ? 'error' : 'ok');
      })
      .catch(function () {
        board.reset();
        saved('Sin guardar', 'err');
        say('No se pudo guardar. Recarga la página y comprueba tu sesión y tu conexión.', 'error');
      })
      .then(function () {
        busy = false;
        board.removeAttribute('aria-busy');
      });
  }

  function move(playerIds, teamId) {
    if (busy) return;
    playerIds.forEach(function (id) { moveOf(id).value = teamId; });
    selected = null;
    submit();
  }

  // ---------- Choosing several players ----------

  function pickDialog() {
    return board.querySelector('#pickDialog');
  }

  function picked() {
    return Array.prototype.slice.call(board.querySelectorAll('[data-pick]:checked')).map(function (input) { return input.value; });
  }

  function syncPick() {
    var count = picked().length;
    var add = board.querySelector('[data-pick-add]');
    add.disabled = count === 0;
    add.textContent = 'Añadir a ' + target.name;
    board.querySelectorAll('[data-pick]').forEach(function (input) {
      input.disabled = target.room > 1 && !input.checked && count >= target.room;
    });
  }

  function filterPick() {
    var query = board.querySelector('[data-pick-search]').value.trim().toLowerCase();
    var shown = 0;
    board.querySelectorAll('[data-pick-row]').forEach(function (row) {
      var fits = row.getAttribute('data-name').toLowerCase().indexOf(query) !== -1
        && (role === '0' || row.getAttribute('data-roles').split(',').indexOf(role) !== -1);
      row.hidden = !fits;
      if (fits) shown++;
    });
    board.querySelector('[data-pick-empty]').hidden = shown > 0;
  }

  function openPick(button) {
    target = { id: button.getAttribute('data-add'), name: button.getAttribute('data-team-name'), room: Number(button.getAttribute('data-room')) };
    role = '0';
    board.querySelector('#pickTitle').textContent = 'Jugadores para ' + target.name;
    board.querySelector('[data-pick-lead]').textContent = (target.room === 1 ? 'Queda 1 puesto' : 'Quedan ' + target.room + ' puestos') + '. Aparecen los inscritos sin equipo.';
    board.querySelector('[data-pick-search]').value = '';
    board.querySelectorAll('[data-pick]').forEach(function (input) {
      input.type = target.room === 1 ? 'radio' : 'checkbox';
      input.name = 'pick';
      input.checked = false;
    });
    board.querySelectorAll('[data-role]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.getAttribute('data-role') === '0')); });
    filterPick();
    syncPick();
    pickDialog().showModal();
  }

  board.addEventListener('click', function (event) {
    if (event.target === pickDialog()) return pickDialog().close();
    var button = event.target.closest('button');
    if (!button) return;
    if (button.hasAttribute('data-sel')) {
      selected = selected === button.getAttribute('data-sel') ? null : button.getAttribute('data-sel');
      paintSelection();
    } else if (button.hasAttribute('data-add')) {
      if (selected) move([selected], button.getAttribute('data-add'));
      else openPick(button);
    } else if (button.hasAttribute('data-rm')) {
      move([button.getAttribute('data-rm')], '');
    } else if (button.hasAttribute('data-role')) {
      role = button.getAttribute('data-role');
      board.querySelectorAll('[data-role]').forEach(function (b) { b.setAttribute('aria-pressed', String(b === button)); });
      filterPick();
    } else if (button.hasAttribute('data-pick-close')) {
      pickDialog().close();
    } else if (button.hasAttribute('data-pick-add')) {
      var ids = picked();
      pickDialog().close();
      move(ids, target.id);
    }
  });
  board.addEventListener('change', function (event) {
    if (event.target.type === 'radio' && event.target.name.indexOf('captain:') === 0) submit();
    else if (event.target.hasAttribute('data-pick')) syncPick();
  });
  board.addEventListener('input', function (event) {
    if (event.target.hasAttribute('data-pick-search')) filterPick();
  });
  // Enter in the search box must not send the board.
  board.addEventListener('keydown', function (event) {
    if (event.key === 'Enter' && event.target.hasAttribute('data-pick-search')) event.preventDefault();
  });
  if (board.tagName === 'FORM') paintSelection();

  // ---------- Team dialogs ----------

  function openDialog(dialog) {
    if (dialog.open) dialog.close();
    dialog.querySelectorAll('[data-edit-error]').forEach(function (p) { p.hidden = true; });
    dialog.showModal();
  }

  // Opened from the address (?editar=…): the same dialog, as a modal.
  document.querySelectorAll('.team-dialog[open]').forEach(openDialog);

  /** admin.js keeps the last failure in its bar; once the dialog is left it has been read. */
  function forgetBatchError() {
    var bar = document.querySelector('[data-save-bar]');
    var note = bar.querySelector('[data-save-message]');
    note.textContent = '';
    note.hidden = true;
    bar.hidden = bar.querySelector('[data-save-all]').hidden;
  }

  document.addEventListener('click', function (event) {
    var opener = event.target.closest('[data-edit-open]');
    if (opener) {
      event.preventDefault();
      openDialog(document.getElementById(opener.getAttribute('data-edit-open')));
      return;
    }
    var dialog = event.target.closest('.team-dialog');
    if (!dialog) return;
    if (event.target.closest('[data-edit-cancel]')) {
      event.preventDefault();
      var undo = dialog.querySelector('[data-undo]');
      if (undo && !undo.hidden) undo.click();
      forgetBatchError();
      dialog.close();
    } else if (event.target.closest('[data-edit-later]')) {
      forgetBatchError();
      dialog.close();
    } else if (event.target.closest('[data-edit-save]')) {
      // The batch save of admin.js: it sends the image too, and every other team left pending.
      event.preventDefault();
      var bar = document.querySelector('[data-save-bar]');
      var saveAll = bar.querySelector('[data-save-all]');
      if (bar.hidden || saveAll.hidden) dialog.close();
      else saveAll.click();
    }
  });

  // admin.js tells how the batch save went in the save bar.
  var note = document.querySelector('[data-save-message]');
  if (note) {
    new MutationObserver(function () {
      if (note.hidden) return;
      var open = document.querySelector('.team-dialog[open]');
      if (note.classList.contains('ok')) {
        if (open) open.close();
        say('');
        saved('Guardado');
        request(location.pathname, { credentials: 'same-origin' }).then(draw).catch(function () { location.reload(); });
        return;
      }
      if (!open) {
        var failedRow = document.querySelector('.team-dialog .row-msg');
        if (failedRow) openDialog(failedRow.closest('.team-dialog'));
        open = failedRow && failedRow.closest('.team-dialog');
      }
      var error = open && open.querySelector('[data-edit-error]');
      // A refused row already says why next to its fields.
      if (!error || open.querySelector('.row-msg')) return;
      error.textContent = note.textContent;
      error.hidden = false;
    }).observe(note, { attributes: true, childList: true });
  }
})();
