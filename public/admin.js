// Small progressive enhancements for the backoffice. Every page works without JavaScript.
(function () {
  // Tournament selector in the sidebar navigates to the same section of the chosen tournament.
  document.querySelectorAll('[data-nav-select]').forEach(function (select) {
    select.addEventListener('change', function () {
      window.location.href = select.value;
    });
  });
  // Selects marked data-autosubmit submit their form when changed.
  document.querySelectorAll('select[data-autosubmit]').forEach(function (select) {
    select.addEventListener('change', function () {
      select.form && select.form.submit();
    });
  });
  // Inputs marked data-digits keep only digits, dots and spaces while typing (MMR, Dota ids, medal cuts).
  // The server validates the value and its range again; this only stops obvious typos before sending.
  document.querySelectorAll('input[data-digits]').forEach(function (input) {
    input.addEventListener('input', function () {
      var clean = input.value.replace(/[^0-9.\s]/g, '');
      if (clean !== input.value) input.value = clean;
    });
  });
})();

// Hero picker dialog (Equipos screen).
(function () {
  var dataEl = document.getElementById('heroes-data');
  var modal = document.getElementById('heroModal');
  if (!dataEl || !modal || typeof modal.showModal !== 'function') return;

  var data = JSON.parse(dataEl.textContent);
  var heroes = data.heroes;
  window.teamRows = window.teamRows || {};
  var grid = document.getElementById('heroGrid');
  var search = document.getElementById('heroSearch');
  var label = document.getElementById('heroTeam');
  var attr = 'any';
  var current = null;

  function render() {
    var query = search.value.trim().toLowerCase();
    var own = current.input.value;
    // Taken = in use by ANOTHER row as the page will be after saving (a hero a row is moving away from is free).
    var taken = window.teamRows.takenBy(current.cell);
    grid.textContent = '';
    heroes.forEach(function (hero) {
      if (attr !== 'any' && hero.attr !== attr) return;
      if (query && hero.name.toLowerCase().indexOf(query) === -1) return;
      var isTaken = Object.prototype.hasOwnProperty.call(taken, hero.slug);
      var button = document.createElement('button');
      button.type = 'button';
      button.className = 'hero' + (hero.slug === own ? ' sel' : '') + (isTaken ? ' taken' : '');
      button.disabled = isTaken;
      button.title = isTaken ? 'Ya lo usa ' + taken[hero.slug] : hero.name;
      var img = document.createElement('img');
      img.loading = 'lazy';
      img.alt = '';
      img.src = '/assets/heroes/' + hero.slug + '.png';
      var name = document.createElement('span');
      name.textContent = hero.name;
      button.appendChild(img);
      button.appendChild(name);
      button.addEventListener('click', function () {
        choose(hero);
      });
      grid.appendChild(button);
    });
  }

  function choose(hero) {
    var cell = current.cell;
    modal.close();
    // The emblem change is staged in its row (see "Team rows"): nothing is saved until that row's Guardar.
    window.teamRows.pickHero(cell, hero);
  }

  document.querySelectorAll('[data-hero-pick]').forEach(function (button) {
    button.addEventListener('click', function () {
      if (window.teamRows.busy) return;
      var cell = button.closest('[data-emblem-cell]');
      current = { cell: cell, input: cell.querySelector('[data-hero-input]') };
      label.textContent = window.teamRows.nameOf(cell);
      search.value = '';
      render();
      modal.showModal();
      search.focus();
    });
  });

  search.addEventListener('input', function () {
    if (current) render();
  });
  document.querySelectorAll('[data-attr]').forEach(function (button) {
    button.addEventListener('click', function () {
      attr = button.getAttribute('data-attr');
      document.querySelectorAll('[data-attr]').forEach(function (b) {
        b.classList.toggle('on', b === button);
      });
      if (current) render();
    });
  });
  var close = modal.querySelector('[data-hero-close]');
  if (close) close.addEventListener('click', function () { modal.close(); });
})();

// Confirmation dialogs. Without JavaScript the trigger simply submits its form.
(function () {
  function wire(trigger, dialogId) {
    var dialog = document.getElementById(dialogId);
    if (!dialog || !trigger || typeof dialog.showModal !== 'function') return;
    trigger.addEventListener('click', function (event) {
      event.preventDefault();
      dialog.showModal();
    });
    var cancel = dialog.querySelector('[data-logout-cancel], [data-confirm-cancel]');
    if (cancel) cancel.addEventListener('click', function () { dialog.close(); });
    // A click on the backdrop lands on the dialog element itself.
    dialog.addEventListener('click', function (event) {
      if (event.target === dialog) dialog.close();
    });
  }
  wire(document.querySelector('[data-logout-open]'), 'logoutDialog');
  document.querySelectorAll('[data-confirm-open]').forEach(function (button) {
    wire(button, button.getAttribute('data-confirm-open'));
  });
})();

// Observadores: the .cfg and the .bat installer are built in the browser from the text on the page (the token is never
// stored server side, so there is no URL that could serve it again). The installer is saved with CRLF line endings
// (the HTML parser normalizes them away).
(function () {
  function wire(attribute, sourceId, crlf) {
    var button = document.querySelector('[' + attribute + ']');
    var source = document.getElementById(sourceId);
    if (!button || !source) return;
    button.addEventListener('click', function () {
      var text = source.textContent;
      if (crlf) text = text.replace(/\r?\n/g, '\r\n');
      var blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      var url = URL.createObjectURL(blob);
      var link = document.createElement('a');
      link.href = url;
      link.download = button.getAttribute(attribute);
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    });
  }
  wire('data-cfg-download', 'cfgText', false);
  wire('data-installer-download', 'installerText', true);
})();

// Team rows (Equipos): every change (fields, hero, uploaded image, removal) is STAGED in its row. Nothing is saved
// until "Guardar cambios", which sends ONE batch for all changed rows; the server validates the final state of the
// whole tournament, so heroes and codes can move between teams in the same save. Each team has a hero OR its own
// image, never both. The new-team row is a separate plain form ("+ Agregar equipo"): it creates a team and reloads.
(function () {
  var cells = Array.prototype.slice.call(document.querySelectorAll('[data-emblem-cell]'));
  if (!cells.length) return;

  var HEROES = '/assets/heroes/';
  var states = [];
  var bar = document.querySelector('[data-save-bar]');
  var replaceDialog = document.getElementById('replaceImageDialog');
  var discardDialog = document.getElementById('discardAllDialog');
  var replacing = null;
  var saving = false;
  var api = window.teamRows || {};
  window.teamRows = api;

  function formIdOf(cell) {
    return cell.querySelector('[data-hero-input]').getAttribute('form');
  }

  function fieldsOf(state) {
    return Array.prototype.slice.call(document.querySelectorAll('[form="' + state.formId + '"]'))
      .filter(function (el) { return el !== state.heroInput; });
  }

  function savedFrom(cell, heroInput) {
    return {
      hasImage: cell.getAttribute('data-has-image') === '1',
      src: cell.getAttribute('data-saved-src') || '',
      src2x: cell.getAttribute('data-saved-src2x') || '',
      hero: heroInput.defaultValue,
      heroName: cell.getAttribute('data-hero-name') || '',
      code: cell.getAttribute('data-code') || '',
    };
  }

  cells.forEach(function (cell) {
    var heroInput = cell.querySelector('[data-hero-input]');
    var state = {
      cell: cell,
      formId: formIdOf(cell),
      row: cell.closest('[data-team-row]'),
      heroInput: heroInput,
      thumb: cell.querySelector('[data-emblem-thumb]'),
      label: cell.querySelector('[data-emblem-label]'),
      marker: cell.querySelector('[data-unsaved]'),
      removeItem: cell.querySelector('[data-remove-image]'),
      saved: savedFrom(cell, heroInput),
      blob: null,
      blobUrl: null,
      removeImage: false,
      hero: heroInput.defaultValue,
      heroName: cell.getAttribute('data-hero-name') || '',
    };
    cell.teamRowState = state;
    states.push(state);
  });
  var rowStates = states.filter(function (state) { return state.row; });

  function dropBlob(state) {
    if (state.blobUrl) URL.revokeObjectURL(state.blobUrl);
    state.blob = null;
    state.blobUrl = null;
  }

  /** The hero the team will have once saved: none while a custom image is staged (the emblem is exclusive). */
  function finalHero(state) {
    return state.blob ? '' : state.hero;
  }

  function isDirty(state) {
    if (state.blob || state.removeImage) return true;
    // A hidden input's value IS its default value (the same attribute), so the staged hero is compared directly.
    if (state.hero !== state.saved.hero) return true;
    return fieldsOf(state).some(function (el) { return el.value !== el.defaultValue; });
  }

  function message(state, text, kind) {
    if (!state.row) return;
    var next = state.row.nextElementSibling;
    var exists = next && next.classList.contains('row-msg');
    if (!text) {
      if (exists) next.remove();
      return;
    }
    if (!exists) {
      next = document.createElement('tr');
      next.className = 'row-msg';
      next.appendChild(document.createElement('td')).setAttribute('colspan', '5');
      state.row.parentNode.insertBefore(next, state.row.nextSibling);
    }
    var cell = next.firstChild;
    cell.textContent = '';
    var p = document.createElement('p');
    p.className = 'flash ' + kind;
    p.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    p.textContent = text;
    cell.appendChild(p);
  }

  // ---------- The action bar ----------

  var barText = bar && bar.querySelector('[data-save-text]');
  var barMessage = bar && bar.querySelector('[data-save-message]');
  var saveButton = bar && bar.querySelector('[data-save-all]');
  var saveCount = bar && bar.querySelector('[data-save-count]');
  var discardButton = bar && bar.querySelector('[data-discard-all]');
  var barTimer = null;

  function dirtyStates() {
    return rowStates.filter(isDirty);
  }

  function refreshBar() {
    if (!bar) return;
    var count = dirtyStates().length;
    saveCount.textContent = String(count);
    barText.textContent = count === 1 ? '1 equipo con cambios sin guardar' : count + ' equipos con cambios sin guardar';
    // The bar also shows the result of a save for a few seconds.
    bar.hidden = count === 0 && !barMessage.textContent;
    barText.hidden = count === 0;
    saveButton.hidden = count === 0;
    discardButton.hidden = count === 0;
  }

  function barNote(text, kind) {
    if (!bar) return;
    clearTimeout(barTimer);
    barMessage.textContent = text || '';
    barMessage.className = 'save-message' + (text ? ' ' + kind : '');
    barMessage.hidden = !text;
    refreshBar();
    if (text && kind === 'ok') {
      barTimer = setTimeout(function () { barNote('', ''); }, 6000);
    }
  }

  function refreshDirty(state) {
    if (state.row) {
      var dirty = isDirty(state);
      state.marker.hidden = !dirty;
      state.row.classList.toggle('dirty', dirty);
      var undo = state.row.querySelector('[data-undo]');
      if (undo) undo.hidden = !dirty;
    }
    refreshBar();
  }

  // ---------- Drawing a row ----------

  /** Draws the row's emblem from its state: staged image, saved image, hero, or the code tile. */
  function render(state) {
    var kind = state.blob ? 'staged' : state.saved.hasImage && !state.removeImage ? 'saved' : '';
    var thumb = state.thumb;
    thumb.textContent = '';
    var full = '';
    var fallback = '';
    var source = '';
    if (kind) {
      var img = document.createElement('img');
      img.alt = '';
      if (kind === 'staged') {
        img.src = state.blobUrl;
        full = state.blobUrl;
      } else {
        img.src = state.saved.src;
        img.srcset = state.saved.src + ' 1x, ' + state.saved.src2x + ' 2x';
        full = state.saved.src2x;
        fallback = state.saved.src;
      }
      source = 'Imagen propia';
      thumb.appendChild(img);
    } else if (state.hero) {
      var portrait = document.createElement('img');
      portrait.alt = '';
      portrait.src = HEROES + state.hero + '.png';
      thumb.appendChild(portrait);
      full = portrait.getAttribute('src');
      source = state.heroName;
    } else {
      var tile = document.createElement('span');
      tile.className = 'emblem-code';
      var color = state.cell.getAttribute('data-color');
      if (color) tile.style.setProperty('--tc', color);
      tile.textContent = state.saved.code || '?';
      thumb.appendChild(tile);
    }
    var name = state.row ? api.nameOf(state.cell) : '';
    thumb.disabled = !full;
    ['data-full', 'data-fallback', 'data-source', 'aria-label'].forEach(function (attr) { thumb.removeAttribute(attr); });
    if (full) {
      thumb.setAttribute('data-full', full);
      if (fallback) thumb.setAttribute('data-fallback', fallback);
      thumb.setAttribute('data-source', source);
      thumb.setAttribute('aria-label', 'Ver emblema' + (name ? ' de ' + name : ''));
    }
    thumb.setAttribute('data-name', name);
    var text = kind ? 'Imagen propia' : state.hero ? state.heroName : 'Sin emblema';
    state.label.textContent = text;
    state.label.parentNode.title = text;
    state.cell.setAttribute('data-has-image', kind ? '1' : '0');
    state.heroInput.value = state.hero;
    if (state.removeItem) state.removeItem.hidden = !kind;
    refreshDirty(state);
  }

  function stateOf(cell) {
    return cell.teamRowState;
  }

  /** The team's name as currently typed in its row (the saved name when that field is empty). */
  api.nameOf = function (cell) {
    var input = document.querySelector('[form="' + formIdOf(cell) + '"][name="name"]');
    var typed = input ? input.value.trim() : '';
    return typed || cell.getAttribute('data-team-name') || 'el equipo';
  };

  /** Labels built from the name follow what is typed. */
  function refreshNames(state) {
    var name = api.nameOf(state.cell);
    state.thumb.setAttribute('data-name', state.row ? name : '');
    if (state.thumb.getAttribute('aria-label')) state.thumb.setAttribute('aria-label', 'Ver emblema de ' + name);
    var file = state.cell.querySelector('[data-image-file]');
    if (file) file.setAttribute('aria-label', 'Imagen del equipo ' + name);
  }

  /**
   * Heroes in use right now by the OTHER rows, as the page will be after saving: a hero another row is moving away
   * from (or replacing by an image) is free; one it is about to take is taken. Value: the team's name.
   */
  api.takenBy = function (cell) {
    var taken = {};
    rowStates.forEach(function (state) {
      if (state.cell === cell) return;
      var hero = finalHero(state);
      if (hero) taken[hero] = api.nameOf(state.cell);
    });
    return taken;
  };

  // ---------- Staging ----------

  api.stageImage = function (cell, blob) {
    var state = stateOf(cell);
    dropBlob(state);
    state.blob = blob;
    state.blobUrl = URL.createObjectURL(blob);
    state.removeImage = false;
    message(state, '');
    render(state);
  };

  /** "Quitar imagen": drops a staged image (back to what the row had) or removes the saved one. */
  api.stageRemoval = function (cell) {
    var state = stateOf(cell);
    if (state.blob) dropBlob(state);
    else state.removeImage = state.saved.hasImage;
    message(state, '');
    render(state);
  };

  function applyHero(state, hero) {
    dropBlob(state);
    state.removeImage = state.saved.hasImage;
    state.hero = hero.slug;
    state.heroName = hero.name;
    message(state, '');
    render(state);
  }

  /** Picking a hero while an image shows means giving the image up, so it asks first (the change is still staged). */
  api.pickHero = function (cell, hero) {
    var state = stateOf(cell);
    var showsImage = state.blob || (state.saved.hasImage && !state.removeImage);
    if (showsImage && replaceDialog && typeof replaceDialog.showModal === 'function') {
      replacing = { state: state, hero: hero };
      replaceDialog.showModal();
      return;
    }
    applyHero(state, hero);
  };

  if (replaceDialog) {
    var confirmReplace = replaceDialog.querySelector('[data-replace-confirm]');
    if (confirmReplace) {
      confirmReplace.addEventListener('click', function () {
        if (replacing) applyHero(replacing.state, replacing.hero);
        replacing = null;
        replaceDialog.close();
      });
    }
    replaceDialog.addEventListener('close', function () { replacing = null; });
  }

  function undo(state) {
    dropBlob(state);
    state.removeImage = false;
    state.hero = state.saved.hero;
    state.heroName = state.saved.heroName;
    fieldsOf(state).forEach(function (el) { el.value = el.defaultValue; });
    message(state, '');
    render(state);
  }

  // ---------- Saving everything at once ----------

  /** Redraws one row from the server's JSON. */
  function applySaved(state, team) {
    var values = { code: team.code, name: team.name, captain: team.captain || '' };
    fieldsOf(state).forEach(function (el) {
      if (Object.prototype.hasOwnProperty.call(values, el.name)) el.value = values[el.name];
    });
    dropBlob(state);
    state.removeImage = false;
    state.hero = team.hero || '';
    state.heroName = team.heroName || '';
    var image = team.emblem.kind === 'image';
    state.saved = {
      hasImage: image,
      src: image ? team.emblem.src : '',
      src2x: image ? team.emblem.src2x : '',
      hero: state.hero,
      heroName: state.heroName,
      code: team.code,
    };
    state.cell.setAttribute('data-code', team.code);
    state.cell.setAttribute('data-team-name', team.name);
    state.heroInput.value = state.hero;
    state.heroInput.defaultValue = state.hero;
    fieldsOf(state).forEach(function (el) { el.defaultValue = el.value; });
    message(state, '');
    render(state);
  }

  function rowPayload(state) {
    var value = function (name) {
      var el = document.querySelector('[form="' + state.formId + '"][name="' + name + '"]');
      return el ? el.value : '';
    };
    var emblem = 'keep';
    if (state.blob) emblem = 'image';
    else if (state.removeImage || state.hero !== state.saved.hero) emblem = state.hero ? 'hero' : 'none';
    var payload = {
      id: Number(state.row.getAttribute('data-team-id')),
      code: value('code'),
      name: value('name'),
      captain: value('captain'),
      hero: emblem === 'hero' ? state.hero : null,
      emblem: emblem,
    };
    if (emblem === 'image') payload.imageField = 'image_' + payload.id;
    return payload;
  }

  var region = document.querySelector('[data-busy-region]');
  var overlay = region && region.querySelector('[data-busy]');
  var busyText = overlay && overlay.querySelector('[data-busy-text]');
  var progress = overlay && overlay.querySelector('[data-busy-progress]');
  var progressFill = overlay && overlay.querySelector('[data-busy-fill]');
  var frozen = [];

  /** While saving, nothing on the table can be touched; the sidebar and the page stay usable. */
  function setSaving(on) {
    saving = on;
    api.busy = on;
    saveButton.disabled = on;
    discardButton.disabled = on;
    saveButton.classList.toggle('is-busy', on);
    saveButton.querySelector('[data-save-label]').textContent = on ? 'Guardando…' : 'Guardar cambios';
    if (!region) return;
    var table = region.querySelector('table');
    region.classList.toggle('is-saving', on);
    overlay.hidden = !on;
    if (on) {
      region.setAttribute('aria-busy', 'true');
      if (table) table.setAttribute('aria-busy', 'true');
    } else {
      region.removeAttribute('aria-busy');
      if (table) table.removeAttribute('aria-busy');
    }
    if ('inert' in region) {
      region.querySelector('.card').inert = on;
    } else if (on) {
      // No inert support: disable every control that is still enabled, and restore exactly those afterwards.
      frozen = Array.prototype.filter.call(region.querySelectorAll('input, button, select, textarea, summary'), function (el) { return !el.disabled; });
      frozen.forEach(function (el) { el.disabled = true; });
    } else {
      frozen.forEach(function (el) { el.disabled = false; });
      frozen = [];
    }
  }

  function showProgress(images) {
    progress.hidden = images === 0;
    progressFill.style.width = '0%';
    busyText.textContent = images > 0 ? 'Subiendo ' + images + (images === 1 ? ' imagen…' : ' imágenes…') : 'Guardando cambios…';
  }

  function handleSaved(status, body, redirected) {
    setSaving(false);
    if (status >= 200 && status < 300 && body.teams) {
      body.teams.forEach(function (team) {
        var row = document.querySelector('[data-team-row][data-team-id="' + team.id + '"]');
        if (row) applySaved(stateOf(row.querySelector('[data-emblem-cell]')), team);
      });
      barNote(body.message || 'Cambios guardados.', 'ok');
    } else if (body.errors) {
      var first = null;
      Object.keys(body.errors).forEach(function (id) {
        var row = document.querySelector('[data-team-row][data-team-id="' + id + '"]');
        if (!row) return;
        message(stateOf(row.querySelector('[data-emblem-cell]')), body.errors[id], 'error');
        if (!first) first = row;
      });
      barNote('No se guardó nada: corrige las filas marcadas y vuelve a guardar. Tus cambios siguen aquí.', 'error');
      if (first && first.scrollIntoView) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
    } else if (status === 401 || status === 403 || redirected) {
      barNote('La sesión caducó. Recarga la página e inicia sesión de nuevo; tus cambios siguen aquí hasta entonces.', 'error');
    } else {
      barNote(body.error || 'No se pudieron guardar los cambios. Inténtalo de nuevo.', 'error');
    }
  }

  function saveAll() {
    if (saving) return;
    var dirty = dirtyStates();
    if (!dirty.length) return;
    rowStates.forEach(function (state) { message(state, ''); });
    barNote('', '');
    var data = new FormData();
    data.set('rows', JSON.stringify(dirty.map(rowPayload)));
    var images = 0;
    dirty.forEach(function (state) {
      if (state.blob) {
        images++;
        var id = state.row.getAttribute('data-team-id');
        data.set('image_' + id, state.blob, state.blob.type === 'image/png' ? 'equipo.png' : 'equipo.webp');
      }
    });
    setSaving(true);
    showProgress(images);
    // XMLHttpRequest, not fetch: it reports how much of the upload has been sent.
    var url = bar.getAttribute('data-batch-url');
    var xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    xhr.setRequestHeader('Accept', 'application/json');
    xhr.upload.onprogress = function (event) {
      if (!images || !event.lengthComputable) return;
      var percent = Math.round(100 * event.loaded / event.total);
      progressFill.style.width = percent + '%';
      busyText.textContent = 'Subiendo ' + images + (images === 1 ? ' imagen… ' : ' imágenes… ') + percent + '%';
    };
    xhr.upload.onload = function () {
      progress.hidden = true;
      busyText.textContent = 'Guardando cambios…';
    };
    xhr.onload = function () {
      var body = {};
      try { body = JSON.parse(xhr.responseText); } catch (error) { body = {}; }
      handleSaved(xhr.status, body, Boolean(xhr.responseURL) && xhr.responseURL.indexOf(url) === -1);
    };
    xhr.onerror = xhr.ontimeout = function () {
      setSaving(false);
      barNote('No se pudo guardar. Revisa tu conexión e inténtalo de nuevo.', 'error');
    };
    xhr.send(data);
  }

  function discardAll() {
    rowStates.forEach(function (state) { if (isDirty(state)) undo(state); });
    barNote('', '');
  }

  if (saveButton) saveButton.addEventListener('click', saveAll);
  if (discardButton) {
    discardButton.addEventListener('click', function () {
      if (discardDialog && typeof discardDialog.showModal === 'function') discardDialog.showModal();
      else discardAll();
    });
  }
  if (discardDialog) {
    var confirmDiscard = discardDialog.querySelector('[data-discard-confirm]');
    if (confirmDiscard) {
      confirmDiscard.addEventListener('click', function () {
        discardAll();
        discardDialog.close();
      });
    }
  }

  states.forEach(function (state) {
    render(state);
    if (!state.row) return;
    var undoButton = state.row.querySelector('[data-undo]');
    if (undoButton) undoButton.addEventListener('click', function () { undo(state); });
  });
  refreshBar();

  // Typing in any field of a row marks that row as unsaved.
  document.addEventListener('input', function (event) {
    var formId = event.target && event.target.getAttribute && event.target.getAttribute('form');
    if (!formId) return;
    states.forEach(function (state) {
      if (state.formId !== formId) return;
      if (state.row) message(state, '');
      if (event.target.name === 'name') refreshNames(state);
      refreshDirty(state);
    });
  });

  // Leaving with unsaved edits asks first. Only "+ Agregar equipo" with nothing else pending goes through silently.
  var leaving = false;
  document.addEventListener('submit', function (event) {
    var form = event.target;
    if (saving) {
      event.preventDefault();
      return;
    }
    // The page is left when the POST response arrives, long after this event: the flag stays set until then
    // (a submit blocked by another listener, or a page restored from the back-forward cache, resets it).
    if (form && form.matches && form.matches('#team-new') && !dirtyStates().length) {
      leaving = true;
      setTimeout(function () { if (event.defaultPrevented) leaving = false; }, 0);
    }
  }, true);
  window.addEventListener('pageshow', function () { leaving = false; });
  window.addEventListener('beforeunload', function (event) {
    if (leaving || !states.some(isDirty)) return;
    event.preventDefault();
    event.returnValue = '';
  });
})();

// Custom team image: pick a file, crop it to 16:9 with Cropper.js, upload the result.
(function () {
  var modal = document.getElementById('imageModal');
  if (!modal || typeof modal.showModal !== 'function') return;

  var MAX_BYTES = 5 * 1024 * 1024;
  var TYPES = ['image/jpeg', 'image/png', 'image/webp'];
  var WRONG = 'La imagen debe ser JPG, PNG o WebP de hasta 5 MB.';
  var OUT = { width: 1024, height: 576 };
  var DARK = '#0f1114'; // the public site's panel colour
  var BLUR_PX = 24; // at 1024 px wide; scaled for smaller renders
  var MIN_OVERLAP = 0.02; // less of the frame than this covered by the picture would upload a blank image
  var SOURCE_MAX = 1600; // longest side of the copy used for the blurred backdrop

  var image = document.getElementById('cropImage');
  var editor = document.getElementById('imageEditor');
  var errorBox = document.getElementById('imageError');
  var teamLabel = document.getElementById('imageTeam');
  var zoom = document.getElementById('cropZoom');
  var fillBox = document.getElementById('cropFill');
  var saveButton = document.getElementById('cropSave');
  var cancelButton = document.getElementById('cropCancel');
  var rotateButton = document.getElementById('cropRotate');
  var fitButton = document.getElementById('cropFit');
  var cropper = null;
  var objectUrl = null;
  var targetCell = null;
  var saving = false;
  var loadToken = 0;
  var rotation = 0;
  var sources = {};
  var lastFit = 'cover';
  var bgMode = 'blur';

  function showError(message) {
    errorBox.textContent = message || '';
    errorBox.hidden = !message;
  }

  function idle() {
    saving = false;
    saveButton.disabled = false;
    cancelButton.disabled = false;
    saveButton.textContent = 'Usar imagen';
    modal.classList.remove('busy');
  }

  function cleanup() {
    loadToken++;
    image.onload = null;
    image.onerror = null;
    if (cropper) { cropper.destroy(); cropper = null; }
    if (objectUrl) { URL.revokeObjectURL(objectUrl); objectUrl = null; }
    image.removeAttribute('src');
    sources = {};
    rotation = 0;
    lastFit = 'cover';
    fillBox.hidden = true;
    modal.style.removeProperty('--fill');
    idle();
  }

  // ---------- Background fill (the area of the 16:9 frame the picture does not cover) ----------

  /** The picture with the chosen rotation, capped in size; used for the blurred backdrop. */
  function rotatedSource() {
    if (sources[rotation]) return sources[rotation];
    var nw = image.naturalWidth;
    var nh = image.naturalHeight;
    var scale = Math.min(1, SOURCE_MAX / Math.max(nw, nh));
    var w = Math.max(1, Math.round(nw * scale));
    var h = Math.max(1, Math.round(nh * scale));
    var odd = rotation % 180 !== 0;
    var canvas = document.createElement('canvas');
    canvas.width = odd ? h : w;
    canvas.height = odd ? w : h;
    var ctx = canvas.getContext('2d');
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(rotation * Math.PI / 180);
    ctx.drawImage(image, -w / 2, -h / 2, w, h);
    sources[rotation] = canvas;
    return canvas;
  }

  /** The same picture scaled to COVER the frame, blurred and slightly darkened. */
  function drawBackdrop(ctx, width, height) {
    var src = rotatedSource();
    var blur = BLUR_PX * width / OUT.width;
    var margin = blur * 2.5; // draw past the edges so the blur does not fade into transparency there
    var scale = Math.max((width + margin * 2) / src.width, (height + margin * 2) / src.height);
    var dw = src.width * scale;
    var dh = src.height * scale;
    var dx = (width - dw) / 2;
    var dy = (height - dh) / 2;
    if ('filter' in ctx) {
      ctx.filter = 'blur(' + blur + 'px)';
      ctx.drawImage(src, dx, dy, dw, dh);
      ctx.filter = 'none';
    } else {
      // No canvas filter (older Safari): shrink a lot, then stretch back smoothly.
      var tiny = document.createElement('canvas');
      tiny.width = 48;
      tiny.height = Math.round(48 * height / width);
      var tctx = tiny.getContext('2d');
      tctx.drawImage(src, (dx / width) * tiny.width, (dy / height) * tiny.height, (dw / width) * tiny.width, (dh / height) * tiny.height);
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(tiny, 0, 0, width, height);
    }
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.fillRect(0, 0, width, height);
  }

  /** Shows the chosen fill behind the crop frame and in the three previews. */
  function applyFill() {
    modal.setAttribute('data-bg', bgMode);
    if (bgMode !== 'blur' || !image.naturalWidth) {
      modal.style.removeProperty('--fill');
      return;
    }
    var canvas = document.createElement('canvas');
    canvas.width = 480;
    canvas.height = 270;
    drawBackdrop(canvas.getContext('2d'), canvas.width, canvas.height);
    modal.style.setProperty('--fill', 'url("' + canvas.toDataURL('image/jpeg', 0.7) + '")');
  }

  /** The fill layer follows the crop frame. */
  function placeFill() {
    if (!cropper) return;
    var box = cropper.getCropBoxData();
    fillBox.style.left = box.left + 'px';
    fillBox.style.top = box.top + 'px';
    fillBox.style.width = box.width + 'px';
    fillBox.style.height = box.height + 'px';
    fillBox.hidden = false;
  }

  modal.querySelectorAll('input[name="cropBg"]').forEach(function (radio) {
    radio.addEventListener('change', function () {
      if (!radio.checked) return;
      bgMode = radio.value;
      applyFill();
    });
  });

  // ---------- Zoom, fit, rotate ----------

  /** Zoom ratios (canvas width / natural width): from half of "whole image fits" up to a few times "covers". */
  function limits() {
    var box = cropper.getCropBoxData();
    var canvas = cropper.getCanvasData();
    var contain = Math.min(box.width / canvas.naturalWidth, box.height / canvas.naturalHeight);
    var cover = Math.max(box.width / canvas.naturalWidth, box.height / canvas.naturalHeight);
    return { contain: contain, cover: cover, min: contain * 0.5, max: Math.max(cover * 5, contain * 2) };
  }

  function sliderToRatio(value) {
    var l = limits();
    return l.min * Math.pow(l.max / l.min, value / 100);
  }

  function syncSlider(ratio) {
    var l = limits();
    var value = 100 * Math.log(ratio / l.min) / Math.log(l.max / l.min);
    zoom.value = Math.max(0, Math.min(100, value));
  }

  /** 'contain': the whole picture inside the frame. 'cover': the frame filled. Either way, centred. */
  function fit(kind) {
    if (!cropper) return;
    lastFit = kind;
    var l = limits();
    var box = cropper.getCropBoxData();
    cropper.zoomTo(kind === 'contain' ? l.contain : l.cover);
    var canvas = cropper.getCanvasData();
    cropper.setCanvasData({
      left: box.left + (box.width - canvas.width) / 2,
      top: box.top + (box.height - canvas.height) / 2,
    });
    syncSlider(kind === 'contain' ? l.contain : l.cover);
  }

  /** The frame is the largest 16:9 area of the stage, fixed; the picture moves and scales inside it. */
  function sizeFrame() {
    var c = cropper.getContainerData();
    var width = Math.min(c.width - 16, (c.height - 16) * 16 / 9);
    var height = width * 9 / 16;
    cropper.setCropBoxData({ left: (c.width - width) / 2, top: (c.height - height) / 2, width: width, height: height });
    placeFill();
  }

  function startCropper() {
    if (typeof window.Cropper !== 'function') {
      showError('No se pudo cargar el recortador. Recarga la página e inténtalo de nuevo.');
      editor.hidden = true;
      saveButton.disabled = true;
      return;
    }
    cropper = new window.Cropper(image, {
      aspectRatio: 16 / 9,
      viewMode: 0, // the picture may be smaller than the frame
      dragMode: 'move',
      autoCropArea: 1,
      cropBoxMovable: false,
      cropBoxResizable: false,
      toggleDragModeOnDblclick: false,
      modal: false, // the area outside the frame is dimmed by CSS, so the fill stays visible inside it
      background: false,
      guides: false,
      center: false,
      highlight: false,
      responsive: true,
      preview: modal.querySelectorAll('.im-preview'),
      ready: function () {
        sizeFrame();
        fit('cover');
        applyFill();
      },
      zoom: function (event) {
        var l = limits();
        var ratio = event.detail.ratio;
        if (ratio < l.min - 1e-6 || ratio > l.max + 1e-6) {
          event.preventDefault();
          return;
        }
        syncSlider(ratio);
      },
      cropmove: function () { lastFit = null; },
    });
  }

  function open(file, cell, label) {
    cleanup();
    showError('');
    targetCell = cell;
    teamLabel.textContent = label;
    editor.hidden = false;
    objectUrl = URL.createObjectURL(file);
    // Only the latest file may start the cropper: a slower earlier load is ignored (and its handlers replaced).
    var token = ++loadToken;
    image.onload = function () { if (token === loadToken) startCropper(); };
    // A file that only has an image extension: the browser cannot decode it, so there is nothing to crop.
    image.onerror = function () {
      if (token !== loadToken) return;
      editor.hidden = true;
      saveButton.disabled = true;
      showError(WRONG);
    };
    image.src = objectUrl;
    modal.showModal();
  }

  function openError(message, label) {
    cleanup();
    teamLabel.textContent = label;
    editor.hidden = true;
    saveButton.disabled = true;
    showError(message);
    modal.showModal();
  }

  document.querySelectorAll('[data-image-pick]').forEach(function (button) {
    var input = button.parentElement.querySelector('[data-image-file]');
    button.addEventListener('click', function () {
      if (window.teamRows.busy) return;
      input.click();
    });
    input.addEventListener('change', function () {
      var file = input.files && input.files[0];
      if (!file) return;
      var type = file.type;
      var size = file.size;
      input.value = '';
      // The dialog names the team as it is typed in the row right now, not as it was last saved.
      var cell = button.closest('[data-emblem-cell]');
      var label = window.teamRows.nameOf(cell);
      if (TYPES.indexOf(type) === -1 || size > MAX_BYTES) return openError(WRONG, label);
      open(file, cell, label);
    });
  });

  zoom.addEventListener('input', function () {
    if (!cropper) return;
    lastFit = null;
    cropper.zoomTo(sliderToRatio(Number(zoom.value)));
  });
  fitButton.addEventListener('click', function () { fit('contain'); });
  rotateButton.addEventListener('click', function () {
    if (!cropper) return;
    rotation = (rotation + 90) % 360;
    cropper.rotate(90);
    fit(lastFit || 'cover');
    applyFill();
  });
  window.addEventListener('resize', function () {
    if (cropper) setTimeout(placeFill, 80);
  });

  cancelButton.addEventListener('click', function () {
    if (!saving) modal.close();
  });
  modal.addEventListener('cancel', function (event) { if (saving) event.preventDefault(); });
  modal.addEventListener('close', cleanup);

  /** Share of the 16:9 frame that the picture covers (0 when it was dragged completely outside). */
  function overlapShare() {
    var picture = cropper.getCanvasData();
    var frame = cropper.getCropBoxData();
    var width = Math.min(picture.left + picture.width, frame.left + frame.width) - Math.max(picture.left, frame.left);
    var height = Math.min(picture.top + picture.height, frame.top + frame.height) - Math.max(picture.top, frame.top);
    if (width <= 0 || height <= 0) return 0;
    return (width * height) / (frame.width * frame.height);
  }

  /** 1024x576: the fill underneath, the framed picture on top. Null when nothing of the picture is inside the frame. */
  function renderOutput() {
    var crop = cropper.getCroppedCanvas({
      width: OUT.width,
      height: OUT.height,
      fillColor: bgMode === 'dark' ? DARK : 'transparent',
      imageSmoothingQuality: 'high',
    });
    if (!crop) return null;
    if (bgMode !== 'blur') return crop;
    var out = document.createElement('canvas');
    out.width = OUT.width;
    out.height = OUT.height;
    var ctx = out.getContext('2d');
    drawBackdrop(ctx, OUT.width, OUT.height);
    ctx.drawImage(crop, 0, 0);
    return out;
  }

  function toBlob(canvas) {
    return new Promise(function (resolve) {
      canvas.toBlob(function (webp) {
        if (webp && webp.type === 'image/webp') return resolve(webp);
        canvas.toBlob(function (png) { resolve(png); }, 'image/png');
      }, 'image/webp', 0.92);
    });
  }

  saveButton.addEventListener('click', function () {
    if (!cropper || saving) return;
    saving = true;
    showError('');
    saveButton.disabled = true;
    cancelButton.disabled = true;
    saveButton.textContent = 'Procesando…';
    modal.classList.add('busy');
    var failed = function (message) {
      idle();
      showError(message);
    };
    if (overlapShare() < MIN_OVERLAP) return failed('Mueve la imagen dentro del recuadro antes de guardar.');
    var canvas = renderOutput();
    if (!canvas) return failed('La imagen quedó fuera del recuadro. Acércala o pulsa «Ajustar completa».');
    toBlob(canvas).then(function (blob) {
      if (!blob) return failed('No se pudo preparar la imagen.');
      if (blob.size > MAX_BYTES) return failed(WRONG);
      // Staged in the row: nothing is uploaded until that row's Guardar.
      window.teamRows.stageImage(targetCell, blob);
      idle();
      modal.close();
    }).catch(function () {
      failed('No se pudo preparar la imagen. Inténtalo de nuevo.');
    });
  });
})();

// Emblem menu ("Cambiar"): a popover menu, removal and hero-over-image confirmations.
(function () {
  var menus = Array.prototype.slice.call(document.querySelectorAll('[data-emblem-menu]'));
  if (!menus.length) return;

  function closeMenus(except) {
    menus.forEach(function (menu) { if (menu !== except) menu.open = false; });
  }
  window.closeEmblemMenus = closeMenus;

  // The table sits in a scrolling card, so the popover is positioned against the viewport.
  function place(menu) {
    var pop = menu.querySelector('.emblem-pop');
    var anchor = menu.querySelector('summary').getBoundingClientRect();
    pop.style.top = '0px';
    pop.style.left = '0px';
    var box = pop.getBoundingClientRect();
    var left = Math.max(8, Math.min(anchor.left, document.documentElement.clientWidth - box.width - 8));
    var top = anchor.bottom + 4;
    if (top + box.height > window.innerHeight - 8) top = Math.max(8, anchor.top - box.height - 4);
    pop.style.left = left + 'px';
    pop.style.top = top + 'px';
  }

  menus.forEach(function (menu) {
    menu.addEventListener('toggle', function () {
      if (!menu.open) return;
      closeMenus(menu);
      place(menu);
      var first = menu.querySelector('.emblem-pop button');
      if (first) first.focus();
    });
    // Choosing anything closes the menu.
    menu.querySelector('.emblem-pop').addEventListener('click', function (event) {
      if (event.target.closest('button')) menu.open = false;
    });
    menu.addEventListener('keydown', function (event) {
      if (event.key === 'Escape' && menu.open) {
        menu.open = false;
        menu.querySelector('summary').focus();
      }
    });
  });
  document.addEventListener('click', function (event) {
    if (!event.target.closest('[data-emblem-menu]')) closeMenus();
  });
  window.addEventListener('resize', function () { closeMenus(); });
  window.addEventListener('scroll', function () { closeMenus(); }, true);

  // Removal asks first, then is staged in the row like every other emblem change.
  var removeDialog = document.getElementById('removeImageDialog');
  if (removeDialog && typeof removeDialog.showModal === 'function') {
    var pendingCell = null;
    document.querySelectorAll('[data-remove-image]').forEach(function (button) {
      button.addEventListener('click', function () {
        if (window.teamRows.busy) return;
        pendingCell = button.closest('[data-emblem-cell]');
        removeDialog.querySelector('[data-remove-team]').textContent = window.teamRows.nameOf(pendingCell);
        removeDialog.showModal();
      });
    });
    removeDialog.querySelector('[data-remove-confirm]').addEventListener('click', function () {
      if (pendingCell) window.teamRows.stageRemoval(pendingCell);
      pendingCell = null;
      removeDialog.close();
    });
  }

  document.querySelectorAll('dialog').forEach(function (dialog) {
    var cancel = dialog.querySelector('[data-dialog-cancel]');
    if (cancel) cancel.addEventListener('click', function () { dialog.close(); });
    if (dialog.id === 'removeImageDialog' || dialog.id === 'replaceImageDialog') {
      dialog.addEventListener('click', function (event) { if (event.target === dialog) dialog.close(); });
    }
  });
})();

// Emblem viewer: a lightbox with the thumbnail's picture at real size.
(function () {
  var dialog = document.getElementById('emblemViewer');
  if (!dialog || typeof dialog.showModal !== 'function') return;
  var picture = document.getElementById('emblemViewerImage');
  var caption = document.getElementById('emblemViewerCaption');
  var opener = null;

  document.addEventListener('click', function (event) {
    var thumb = event.target.closest('[data-emblem-view]');
    if (!thumb || thumb.disabled || !thumb.getAttribute('data-full')) return;
    if (window.teamRows && window.teamRows.busy) return;
    opener = thumb;
    var fallback = thumb.getAttribute('data-fallback');
    picture.onerror = fallback && picture.src !== fallback ? function () { picture.onerror = null; picture.src = fallback; } : null;
    picture.src = thumb.getAttribute('data-full');
    var viewerCell = thumb.closest('[data-emblem-cell]');
    var name = viewerCell ? window.teamRows.nameOf(viewerCell) : thumb.getAttribute('data-name') || '';
    var source = thumb.getAttribute('data-source') || '';
    picture.alt = name;
    caption.textContent = source ? name + ' · ' + source : name;
    dialog.showModal();
  });

  dialog.querySelector('[data-viewer-close]').addEventListener('click', function () { dialog.close(); });
  // A click on the backdrop lands on the dialog element itself.
  dialog.addEventListener('click', function (event) { if (event.target === dialog) dialog.close(); });
  dialog.addEventListener('close', function () {
    picture.onerror = null;
    picture.removeAttribute('src');
    if (opener) opener.focus();
    opener = null;
  });
})();

// Result forms: optional import of a game from a Dota match id. The lookups run on the server (never from the browser).
(function () {
  var forms = document.querySelectorAll('[data-game-form]');
  if (!forms.length) return;
  var base = location.pathname.replace(/\/(resultados|playoffs)(\/.*)?$/, '');

  function post(path, data) {
    return fetch(base + path, {
      method: 'POST',
      body: new URLSearchParams(data),
      credentials: 'same-origin',
      headers: { Accept: 'application/json' },
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (body) { return { ok: res.ok, body: body }; });
    });
  }

  forms.forEach(function (form) {
    var idInput = form.querySelector('[name="dota_match_id"]');
    var statusEl = form.querySelector('[data-dota-status]');
    var whoBox = form.querySelector('[data-dota-who]');
    var whoSelect = form.querySelector('[name="dota_winner"]');
    var search = form.querySelector('[data-dota-search]');
    var fill = form.querySelector('[data-dota-fill]');
    if (!idInput || !search || !fill) return;
    var original = idInput.value;

    function say(text, kind) {
      statusEl.textContent = text || '';
      statusEl.className = 'dota-status ' + (kind || 'muted');
    }

    function busy(button, on, label) {
      button.disabled = on;
      button.dataset.label = button.dataset.label || button.textContent;
      button.textContent = on ? label : button.dataset.label;
    }

    function doSearch() {
      var id = idInput.value.trim();
      if (!id) { say('Escribe el Match ID de Dota.', 'error'); return; }
      busy(search, true, 'Buscando…');
      say('Consultando la partida…', 'muted');
      post('/dota/buscar', { dota_match_id: id }).then(function (res) {
        busy(search, false);
        if (res.ok && res.body.ok) {
          say('✓ ' + res.body.summary, 'ok');
          whoBox.hidden = false;
        } else {
          say(res.body.error || 'No se pudo consultar la partida.', 'error');
          whoBox.hidden = true;
        }
      }).catch(function () {
        busy(search, false);
        say('No se pudo consultar la partida. Revisa tu conexión.', 'error');
      });
    }

    function setValue(name, value) {
      var input = form.querySelector('[name="' + name + '"]');
      if (input) input.value = String(value);
    }

    function doFill() {
      if (!whoSelect.value) { say('Elige quién ganó la partida.', 'error'); return; }
      busy(fill, true, 'Cargando…');
      post('/dota/autocompletar', {
        dota_match_id: idInput.value.trim(),
        winner: whoSelect.value,
        team1_id: form.getAttribute('data-team1'),
        team2_id: form.getAttribute('data-team2'),
      }).then(function (res) {
        busy(fill, false);
        if (!(res.ok && res.body.ok)) { say(res.body.error || 'No se pudo autocompletar.', 'error'); return; }
        var winner = form.querySelector('input[name="winner"][value="' + res.body.winnerId + '"]');
        if (winner) winner.checked = true;
        setValue('t1_kills', res.body.team1Kills);
        setValue('t1_deaths', res.body.team1Deaths);
        setValue('t2_kills', res.body.team2Kills);
        setValue('t2_deaths', res.body.team2Deaths);
        say('✓ ' + res.body.summary + ' · Datos cargados: revisa y guarda.', 'ok');
      }).catch(function () {
        busy(fill, false);
        say('No se pudo autocompletar. Revisa tu conexión.', 'error');
      });
    }

    search.addEventListener('click', doSearch);
    fill.addEventListener('click', doFill);
    // Enter in the Match ID searches instead of saving the game.
    idInput.addEventListener('keydown', function (event) {
      if (event.key === 'Enter') { event.preventDefault(); doSearch(); }
    });
    // A different id is a different match: look it up again before using it.
    idInput.addEventListener('input', function () {
      if (idInput.value.trim() !== original) {
        whoBox.hidden = true;
        say('', 'muted');
      }
    });
  });
})();

// Live Capturas GSI (list and detail): follow /admin/capturas/eventos and swap the page content in place.
(function () {
  var region = document.querySelector('[data-live-page][data-live-region]');
  var core = window.AdminLiveCore;
  if (!region || !core || !window.EventSource || !window.fetch || !window.DOMParser) return;

  var REFRESH_MS = 3000;
  var source = null;
  var inFlight = false;
  // A change that arrived while a refresh was in flight: refresh once more when it ends, so the last
  // state (e.g. the final one) is never lost.
  var missed = false;
  var stopped = false;

  function rowKeys(root) {
    return Array.prototype.map.call(root.querySelectorAll('[data-capture-key]'), function (row) {
      return row.getAttribute('data-capture-key');
    });
  }

  function openDetails(root) {
    var all = root.querySelectorAll('details');
    var open = [];
    for (var i = 0; i < all.length; i++) if (all[i].open) open.push(i);
    return open;
  }

  function restoreDetails(root, open) {
    var all = root.querySelectorAll('details');
    open.forEach(function (i) {
      if (all[i]) all[i].open = true;
    });
  }

  function calm() {
    return window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  function highlight(root, keys) {
    if (calm()) return;
    root.querySelectorAll('[data-capture-key]').forEach(function (row) {
      if (keys.indexOf(row.getAttribute('data-capture-key')) === -1) return;
      row.classList.add('cap-new');
      row.addEventListener('animationend', function () {
        row.classList.remove('cap-new');
      });
    });
  }

  /** Whether the user is typing in (or has a dialog open inside) the region. */
  function busy() {
    return !!region.querySelector('dialog[open]');
  }

  function swapChildren(fresh) {
    var current = Array.prototype.slice.call(region.children);
    var next = Array.prototype.slice.call(fresh.children);
    var active = document.activeElement;
    var typing = active && region.contains(active) && /^(INPUT|TEXTAREA|SELECT)$/.test(active.tagName);
    if (typing && current.length !== next.length) return false;
    var before = rowKeys(region);
    var open = openDetails(region);
    if (current.length === next.length) {
      current.forEach(function (node, i) {
        // The part holding the focused field stays as it is, so typing is never interrupted.
        if (typing && node.contains(active)) return;
        region.replaceChild(document.importNode(next[i], true), node);
      });
    } else {
      region.textContent = '';
      next.forEach(function (node) {
        region.appendChild(document.importNode(node, true));
      });
    }
    restoreDetails(region, open);
    highlight(region, core.newKeys(before, rowKeys(region)));
    return true;
  }

  function apply(html) {
    var doc = new DOMParser().parseFromString(html, 'text/html');
    var badge = doc.querySelector('[data-live-nav="capturas"]');
    var nav = document.querySelector('[data-live-nav="capturas"]');
    if (badge && nav) nav.innerHTML = badge.innerHTML;
    var fresh = doc.querySelector('[data-live-page][data-live-region]');
    if (fresh) return swapChildren(fresh);
    // The capture is gone (detail page now answers 404): show that page's content and stop listening.
    var main = doc.querySelector('main');
    if (main) {
      region.textContent = '';
      Array.prototype.forEach.call(main.children, function (node) {
        region.appendChild(document.importNode(node, true));
      });
    }
    stop();
    return true;
  }

  function refresh() {
    if (stopped) return;
    if (inFlight) {
      missed = true;
      return;
    }
    if (busy()) {
      // A dialog is open: try again later instead of destroying it.
      window.setTimeout(function () {
        throttle.trigger();
      }, REFRESH_MS);
      return;
    }
    inFlight = true;
    fetch(window.location.pathname + window.location.search, { credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'text/html' } })
      .then(function (res) {
        if (res.redirected && res.url.indexOf('/admin/login') !== -1) {
          window.location.reload();
          return null;
        }
        return res.status === 200 || res.status === 404 ? res.text() : null;
      })
      .then(function (html) {
        if (html && !apply(html)) throttle.trigger();
      })
      .catch(function () {})
      .then(function () {
        inFlight = false;
        if (missed) {
          missed = false;
          throttle.trigger();
        }
      });
  }

  var throttle = core.createThrottle(refresh, REFRESH_MS, {
    setTimeout: function (fn, ms) {
      return window.setTimeout(fn, ms);
    },
    clearTimeout: function (id) {
      window.clearTimeout(id);
    },
  });

  function stop() {
    stopped = true;
    throttle.cancel();
    if (source) source.close();
    source = null;
  }

  source = new EventSource('/admin/capturas/eventos');
  // `hello` arrives on every (re)connect; after a reconnect, changes sent while disconnected were missed.
  var connectedOnce = false;
  source.addEventListener('hello', function () {
    if (connectedOnce) throttle.trigger();
    connectedOnce = true;
  });
  source.addEventListener('change', function () {
    throttle.trigger();
  });
  window.addEventListener('pagehide', stop);
})();

// Banners: the form previews the chosen picture and the button text before anything is uploaded.
(function () {
  var form = document.querySelector('[data-banner-form]');
  if (!form) return;
  var file = form.querySelector('[data-banner-file]');
  var text = form.querySelector('[data-banner-cta-text]');
  var cta = document.querySelector('[data-banner-cta-preview]');
  var objectUrl = null;

  function show(src) {
    document.querySelectorAll('[data-banner-preview-img], [data-banner-preview-img-2]').forEach(function (img) {
      img.src = src;
    });
    document.querySelectorAll('[data-banner-preview-empty], [data-banner-preview-empty-2]').forEach(function (empty) {
      var img = document.createElement('img');
      img.src = src;
      img.alt = '';
      img.setAttribute(empty.hasAttribute('data-banner-preview-empty') ? 'data-banner-preview-img' : 'data-banner-preview-img-2', '');
      empty.parentNode.replaceChild(img, empty);
    });
  }

  if (file) {
    file.addEventListener('change', function () {
      var chosen = file.files && file.files[0];
      if (!chosen || !window.URL || !URL.createObjectURL) return;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
      objectUrl = URL.createObjectURL(chosen);
      show(objectUrl);
    });
  }
  if (text && cta) {
    text.addEventListener('input', function () {
      cta.textContent = text.value;
      cta.hidden = text.value.trim() === '';
    });
  }
})();

// Medal cut editor: show what each range covers, refuse gaps before sending and answer a MMR while typing.
(function () {
  var form = document.querySelector('[data-medals-form]');
  if (!form) return;
  var inputs = Array.prototype.slice.call(form.querySelectorAll('input[data-medal-start]'));
  if (!inputs.length) return;
  var error = form.querySelector('[data-medals-error]');
  var probeInput = document.querySelector('[data-probe-input]');
  var probeOut = document.querySelector('[data-probe-out]');
  var probeNote = document.querySelector('[data-probe-note]');

  function value(input) {
    var digits = input.value.replace(/[^0-9]/g, '');
    return digits === '' ? NaN : parseInt(digits, 10);
  }
  function label(input) {
    return input.getAttribute('data-medal-label') || '';
  }
  function refreshRanges() {
    inputs.forEach(function (input, index) {
      var end = input.parentNode.querySelector('[data-medal-end]');
      if (!end) return;
      var next = inputs[index + 1];
      if (!next) {
        end.textContent = 'sin techo';
        return;
      }
      var nextValue = value(next);
      end.textContent = isFinite(nextValue) ? 'hasta ' + (nextValue - 1).toLocaleString('es-PE') : 'hasta —';
    });
  }
  function firstProblem() {
    for (var i = 1; i < inputs.length; i += 1) {
      var previous = value(inputs[i - 1]);
      var current = value(inputs[i]);
      if (!isFinite(current) || current <= previous) {
        return {
          input: inputs[i],
          message: '«' + label(inputs[i]) + '» debe empezar después de «' + label(inputs[i - 1]) + '» (mínimo ' + (previous + 1) + '), si no esa medalla se queda sin rango.',
        };
      }
    }
    return null;
  }
  function check() {
    var problem = firstProblem();
    inputs.forEach(function (input) {
      if (problem && problem.input === input) input.setAttribute('aria-invalid', 'true');
      else input.removeAttribute('aria-invalid');
    });
    if (error) {
      error.textContent = problem ? problem.message : '';
      error.hidden = !problem;
    }
    return !problem;
  }
  function probe() {
    if (!probeInput || !probeOut) return;
    var mmr = value(probeInput);
    if (!isFinite(mmr)) {
      probeOut.textContent = '—';
      if (probeNote) probeNote.textContent = 'Escribe un MMR y pulsa Probar.';
      return;
    }
    var found = null;
    inputs.forEach(function (input) {
      var start = value(input);
      if (isFinite(start) && start <= mmr) found = input;
    });
    probeOut.textContent = found ? label(found) : '—';
    if (probeNote) probeNote.textContent = found ? 'Con la tabla que estás editando.' : 'Queda por debajo del primer corte.';
  }
  form.addEventListener('input', function (event) {
    if (!event.target.matches('input[data-medal-start]')) return;
    refreshRanges();
    check();
    probe();
  });
  form.addEventListener('submit', function (event) {
    if (check()) return;
    event.preventDefault();
    var invalid = form.querySelector('input[aria-invalid="true"]');
    if (invalid) invalid.focus();
  });
  if (probeInput) probeInput.addEventListener('input', probe);
  refreshRanges();
  check();
  probe();
})();

// Forms marked data-busy-on-submit show the button spinner and block a second submit while the server answers.
(function () {
  document.querySelectorAll('form[data-busy-on-submit]').forEach(function (form) {
    form.addEventListener('submit', function () {
      var button = form.querySelector('button[type="submit"]');
      if (!button) return;
      button.classList.add('is-busy');
      button.setAttribute('aria-busy', 'true');
      button.disabled = true;
      // A failed request must not leave the button stuck: enable it again after a while.
      window.setTimeout(function () {
        button.classList.remove('is-busy');
        button.removeAttribute('aria-busy');
        button.disabled = false;
      }, 30000);
    });
  });
})();

// The previa wheel kit: tick sound, chime, confetti, the spin easing and the spin itself, shared by the turn screen
// of the previa and the seeding of the playoff (S13), so both wheels sound, move and land the same way. The sound
// choice is one setting for both («draftSound» in localStorage).
(function () {
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var muted = false;
  try { muted = window.localStorage.getItem('draftSound') === 'off'; } catch (error) { /* private mode */ }

  // One audio context for the ticks of the spin. Browsers start a context created outside a click suspended,
  // so it is created (or resumed) on the «Girar» click, before the server answers.
  var tickAudio = null;
  function unlockAudio() {
    if (muted) return;
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      if (!tickAudio) tickAudio = new Ctx();
      if (tickAudio.state === 'suspended') tickAudio.resume();
    } catch (error) { tickAudio = null; /* audio is optional */ }
  }
  // A short wooden click, like a peg hitting the pointer. `speed` (0..1) makes the fast ticks a little
  // brighter and softer, the last slow ones lower and clearer.
  function tick(speed) {
    if (muted || !tickAudio || tickAudio.state !== 'running') return;
    try {
      var now = tickAudio.currentTime;
      var osc = tickAudio.createOscillator();
      var gain = tickAudio.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(1100 + 700 * speed + Math.random() * 60, now);
      osc.frequency.exponentialRampToValueAtTime(380, now + 0.03);
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(0.14 - 0.06 * speed, now + 0.003);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.045);
      osc.connect(gain).connect(tickAudio.destination);
      osc.start(now);
      osc.stop(now + 0.05);
    } catch (error) { /* audio is optional */ }
  }
  // Pegs per turn of the wheel, independent of the number of teams: two teams would otherwise give two
  // ticks per turn. Ticks closer than TICK_GAP_MS merge, so the top speed hums instead of buzzing.
  var PEGS = 24;
  var TICK_GAP_MS = 32;

  function chime() {
    if (muted) return;
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      var ctx = new Ctx();
      var now = ctx.currentTime;
      [660, 990, 1320].forEach(function (freq, index) {
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        var at = now + index * 0.085;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.16, at + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.55);
        osc.connect(gain).connect(ctx.destination);
        osc.start(at);
        osc.stop(at + 0.6);
      });
      window.setTimeout(function () { ctx.close(); }, 1400);
    } catch (error) { /* audio is optional */ }
  }

  // T28 · the pick sound: a soft low thump (the player lands) and two quick bright notes a fifth apart (the team
  // takes them), short and unlike the spin's ticks or the chime. It plays on the page loaded after the assign POST;
  // the click that sent it counts as the user's gesture for same-origin autoplay, and a blocked context stays silent.
  function pickSound() {
    if (muted) return;
    try {
      var Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      var ctx = new Ctx();
      if (ctx.state === 'suspended') ctx.resume();
      var now = ctx.currentTime;
      var thump = ctx.createOscillator();
      var thumpGain = ctx.createGain();
      thump.type = 'sine';
      thump.frequency.setValueAtTime(170, now);
      thump.frequency.exponentialRampToValueAtTime(70, now + 0.18);
      thumpGain.gain.setValueAtTime(0.0001, now);
      thumpGain.gain.exponentialRampToValueAtTime(0.24, now + 0.01);
      thumpGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24);
      thump.connect(thumpGain).connect(ctx.destination);
      thump.start(now);
      thump.stop(now + 0.26);
      [784, 1175].forEach(function (freq, index) {
        var osc = ctx.createOscillator();
        var gain = ctx.createGain();
        var at = now + 0.07 + index * 0.08;
        osc.type = 'triangle';
        osc.frequency.value = freq;
        gain.gain.setValueAtTime(0.0001, at);
        gain.gain.exponentialRampToValueAtTime(0.12, at + 0.012);
        gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.3);
        osc.connect(gain).connect(ctx.destination);
        osc.start(at);
        osc.stop(at + 0.32);
      });
      window.setTimeout(function () { ctx.close(); }, 900);
    } catch (error) { /* audio is optional */ }
  }

  // Confetti from the wheel (`from`) over the full-screen canvas #confetti. The seeding ties it to the sound
  // toggle («Sonido y confeti»); the turn screen always throws it. Never with reduced motion.
  function confetti(color, from, options) {
    if (reduce || (options && options.withSound && muted)) return;
    var canvas = document.getElementById('confetti');
    if (!canvas) return;
    var ctx = canvas.getContext('2d');
    var dpr = window.devicePixelRatio || 1;
    canvas.width = window.innerWidth * dpr;
    canvas.height = window.innerHeight * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var colors = [color || '#e6b65f', '#e6b65f', '#f0dcaa', '#eceef7'];
    var origin = from ? from.getBoundingClientRect() : { left: window.innerWidth / 3, width: 0, top: window.innerHeight / 2, height: 0 };
    var parts = [];
    for (var i = 0; i < 150; i += 1) {
      parts.push({
        x: origin.left + origin.width / 2 + (Math.random() - 0.5) * 120,
        y: origin.top + origin.height * 0.2,
        vx: (Math.random() - 0.5) * 13,
        vy: -Math.random() * 12 - 2,
        size: 3 + Math.random() * 6,
        rot: Math.random() * Math.PI,
        vr: (Math.random() - 0.5) * 0.32,
        color: colors[Math.floor(Math.random() * colors.length)]
      });
    }
    var start = performance.now();
    function frame(time) {
      var age = time - start;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      parts.forEach(function (p) {
        p.vy += 0.3;
        p.vx *= 0.992;
        p.x += p.vx;
        p.y += p.vy;
        p.rot += p.vr;
        ctx.save();
        ctx.globalAlpha = Math.max(0, 1 - age / 2400);
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size * 0.6);
        ctx.restore();
      });
      if (age < 2400) window.requestAnimationFrame(frame);
      else ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    }
    window.requestAnimationFrame(frame);
  }

  // Accelerate for the first 18 % (quadratic), then a long quartic deceleration; both halves meet with the
  // same position and speed, so the motion has no kink.
  function spinEase(t) {
    var a = 0.18;
    var c2 = 1 / (Math.pow(1 - a, 3) * (1 + a));
    var c1 = (2 * c2 * Math.pow(1 - a, 3)) / a;
    return t < a ? c1 * t * t : 1 - c2 * Math.pow(1 - t, 4);
  }

  // The hub shows a count, a letter or a captain's name: long names shrink to stay inside it (same rule as the server).
  function hubSize(text) {
    return String(text.length <= 2 ? 64 : Math.max(18, Math.min(40, Math.round(230 / text.length))));
  }

  // One wheel: the disc turns; the labels sit outside it and are moved to their slice's centre every frame,
  // upright. `slice` numbers count from 1 clockwise from the pointer. `root` gets the class «spinning» while it
  // turns. `finish()` lands a running spin at once (the seeding's Esc: the draw is already saved).
  function wheel(options) {
    var disc = options.disc;
    var labels = options.labels || [];
    var count = options.count || 2;
    var labelR = options.labelR || 172;
    var step = 360 / count;
    var rotation = disc ? Number(disc.getAttribute('data-rotation')) || 0 : 0;
    var running = null;
    function place(angle) {
      rotation = angle;
      if (disc) disc.setAttribute('transform', 'rotate(' + angle.toFixed(2) + ')');
      labels.forEach(function (label) {
        var slot = Number(label.getAttribute('data-wheel-label'));
        var rad = (((slot - 0.5) * step + angle) * Math.PI) / 180;
        label.setAttribute('transform', 'translate(' + (labelR * Math.sin(rad)).toFixed(1) + ' ' + (-labelR * Math.cos(rad)).toFixed(1) + ')');
      });
    }
    // Land somewhere inside the winning slice (not always its centre) while staying under the pointer. The slice
    // always comes from the server's draw; the browser only animates it.
    function spinTo(slice, done) {
      var offset = (Math.random() - 0.5) * step * 0.7;
      var target = (((360 - step * (slice - 0.5) + offset) % 360) + 360) % 360;
      var start = rotation;
      var delta = (((target - start) % 360) + 360) % 360;
      if (options.win) options.win.setAttribute('d', 'M0 0');
      if (reduce) {
        place(target);
        done();
        return;
      }
      var total = (5 + Math.floor(Math.random() * 3)) * 360 + delta;
      var duration = options.duration || 5000;
      var began = null;
      var lastPeg = Math.floor(start / (360 / PEGS));
      var lastTickAt = -Infinity;
      var lastAngle = start;
      var lastNow = null;
      if (options.root) options.root.classList.add('spinning');
      if (options.hub) {
        options.hub.textContent = '?';
        options.hub.setAttribute('font-size', hubSize('?'));
      }
      if (options.hubKicker) options.hubKicker.textContent = 'Girando';
      var me = { stopped: false, land: null };
      running = me;
      function land() {
        if (me.stopped) return;
        me.stopped = true;
        running = null;
        place(target);
        if (options.root) options.root.classList.remove('spinning');
        done();
      }
      me.land = land;
      function frame(now) {
        if (me.stopped) return;
        if (began === null) began = now;
        var t = Math.min(1, (now - began) / duration);
        var angle = start + total * spinEase(t);
        place(angle);
        // A tick each time a peg passes the pointer: dense at full speed, spaced out as the wheel slows.
        var peg = Math.floor(angle / (360 / PEGS));
        if (peg !== lastPeg && now - lastTickAt >= TICK_GAP_MS) {
          var degPerMs = lastNow === null ? 0 : (angle - lastAngle) / Math.max(1, now - lastNow);
          tick(Math.min(1, degPerMs / 1.2));
          lastTickAt = now;
        }
        lastPeg = peg;
        lastAngle = angle;
        lastNow = now;
        if (t < 1) window.requestAnimationFrame(frame);
        else land();
      }
      window.requestAnimationFrame(frame);
    }
    return {
      place: place,
      spinTo: spinTo,
      spinning: function () { return running !== null; },
      finish: function () { if (running && running.land) running.land(); }
    };
  }

  window.draftWheelKit = {
    reduce: reduce,
    isMuted: function () { return muted; },
    setMuted: function (value) {
      muted = !!value;
      try { window.localStorage.setItem('draftSound', muted ? 'off' : 'on'); } catch (error) { /* private mode */ }
    },
    unlockAudio: unlockAudio,
    chime: chime,
    pickSound: pickSound,
    confetti: confetti,
    hubSize: hubSize,
    wheel: wheel
  };
})();

// Previa: add-participants dialog (no backdrop close), client-side filters, steppers, the config autosave,
// the board helpers, and the full-screen turn (in-place spin, picker, over-cap dialog, invalidation).
(function () {
  // Same folding as the searchable dropdown: "José" matches "jose" and "JOSE".
  var fold = function (text) {
    return String(text || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  };
  var fmt = function (value) { return Number(value || 0).toLocaleString('es-PE'); };
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var postJson = function (url, body) {
    return fetch(url, { method: 'POST', body: body, credentials: 'same-origin', headers: { Accept: 'application/json' } }).then(function (response) {
      return response.json().then(
        function (data) { return { ok: response.ok, data: data }; },
        function () { return { ok: false, data: null }; }
      );
    });
  };

  // ---- Filters: every [data-filter-scope] filters its [data-filter-row]s by text, role, region, medal and,
  // where the scope has status chips (S12), the pool status: a row shows only when its status chip is pressed.
  function applyFilter(scope) {
    var input = scope.querySelector('[data-filter-q]');
    var needle = fold(input ? input.value : '');
    var role = '';
    scope.querySelectorAll('[data-filter-role][aria-pressed="true"]').forEach(function (chip) { role = chip.getAttribute('data-filter-role'); });
    var regions = Array.prototype.map.call(scope.querySelectorAll('[data-filter-region][aria-pressed="true"]'), function (chip) { return chip.getAttribute('data-filter-region'); });
    var tiers = Array.prototype.map.call(scope.querySelectorAll('[data-filter-tier][aria-pressed="true"]'), function (chip) { return chip.getAttribute('data-filter-tier'); });
    var byStatus = !!scope.querySelector('[data-filter-status]');
    var statuses = Array.prototype.map.call(scope.querySelectorAll('[data-filter-status][aria-pressed="true"]'), function (chip) { return chip.getAttribute('data-filter-status'); });
    var rows = scope.querySelectorAll('[data-filter-row]');
    var shown = 0;
    rows.forEach(function (row) {
      var hit = (needle === '' || fold(row.getAttribute('data-q')).indexOf(needle) !== -1) &&
        (role === '' || (' ' + row.getAttribute('data-roles') + ' ').indexOf(' ' + role + ' ') !== -1) &&
        (regions.length === 0 || regions.indexOf(row.getAttribute('data-region')) !== -1) &&
        (tiers.length === 0 || tiers.indexOf(row.getAttribute('data-tier')) !== -1) &&
        (!byStatus || statuses.indexOf(row.getAttribute('data-status')) !== -1);
      row.hidden = !hit;
      if (hit) shown += 1;
    });
    var empty = scope.querySelector('[data-filter-empty]');
    if (empty) empty.hidden = shown > 0 || rows.length === 0;
    var count = scope.querySelector('[data-filter-count]');
    if (count) count.textContent = String(shown);
    if (scope.id === 'addParticipants') syncBulk();
  }

  // «Añadir los N filtrados» counts exactly the rows the filters and search show, minus the ones already added.
  function bulkRows() {
    var dialog = document.getElementById('addParticipants');
    if (!dialog) return [];
    return Array.prototype.filter.call(dialog.querySelectorAll('[data-filter-row][data-id]'), function (row) {
      return !row.hidden && !row.classList.contains('added');
    });
  }
  function syncBulk() {
    var dialog = document.getElementById('addParticipants');
    var button = dialog && dialog.querySelector('[data-draft-bulk-open]');
    if (!button) return;
    var n = bulkRows().length;
    var label = button.querySelector('[data-draft-bulk-count]');
    if (label) label.textContent = String(n);
    button.disabled = n === 0;
  }
  document.addEventListener('input', function (event) {
    if (!event.target.matches || !event.target.matches('[data-filter-q]')) return;
    var scope = event.target.closest('[data-filter-scope]');
    if (scope) applyFilter(scope);
  });
  document.addEventListener('click', function (event) {
    var chip = event.target.closest && event.target.closest('[data-filter-role],[data-filter-region],[data-filter-tier],[data-filter-status]');
    if (chip) {
      var scope = chip.closest('[data-filter-scope]');
      if (!scope) return;
      if (chip.hasAttribute('data-filter-role')) {
        // Roles are one-of (Todos or a single position); regions, medals and statuses add up.
        scope.querySelectorAll('[data-filter-role]').forEach(function (other) { other.setAttribute('aria-pressed', String(other === chip)); });
      } else {
        chip.setAttribute('aria-pressed', String(chip.getAttribute('aria-pressed') !== 'true'));
      }
      applyFilter(scope);
      return;
    }
    var sort = event.target.closest && event.target.closest('[data-sort]');
    if (sort) {
      var box = sort.closest('[data-filter-scope]');
      var list = box && box.querySelector('[data-sort-list]');
      if (!list) return;
      box.querySelectorAll('[data-sort]').forEach(function (other) { other.setAttribute('aria-pressed', String(other === sort)); });
      var byName = sort.getAttribute('data-sort') === 'name';
      var rows = Array.prototype.slice.call(list.querySelectorAll('[data-filter-row]'));
      rows.sort(function (a, b) {
        if (byName) return a.getAttribute('data-name').localeCompare(b.getAttribute('data-name'), 'es');
        return Number(b.getAttribute('data-mmr')) - Number(a.getAttribute('data-mmr'));
      });
      var tail = list.querySelector('[data-filter-empty]');
      rows.forEach(function (row) { list.insertBefore(row, tail); });
    }
  });

  // ---- Steppers: − and + move the value by data-by inside data-min..data-max; the input still posts it.
  function syncStepper(box) {
    var input = box.querySelector('input');
    if (!input) return;
    var min = Number(box.getAttribute('data-min'));
    var max = Number(box.getAttribute('data-max'));
    var value = Number(input.value);
    box.querySelectorAll('[data-step]').forEach(function (button) {
      var down = Number(button.getAttribute('data-step')) < 0;
      button.disabled = input.value !== '' && isFinite(value) && (down ? value <= min : value >= max);
    });
  }
  document.querySelectorAll('[data-draft-stepper]').forEach(function (box) {
    var input = box.querySelector('input');
    if (!input) return;
    var min = Number(box.getAttribute('data-min'));
    var max = Number(box.getAttribute('data-max'));
    var by = Number(box.getAttribute('data-by')) || 1;
    box.querySelectorAll('[data-step]').forEach(function (button) {
      button.addEventListener('click', function () {
        var value = Number(String(input.value).replace(/\D/g, ''));
        if (input.value === '' || !isFinite(value)) value = min;
        var next = value + Number(button.getAttribute('data-step')) * by;
        // Steps of 500 land on multiples of 500 even when the typed value was not one.
        if (by > 1) next = Math.round(next / by) * by;
        input.value = String(Math.min(max, Math.max(min, next)));
        input.dispatchEvent(new Event('input', { bubbles: true }));
      });
    });
    input.addEventListener('input', function () { syncStepper(box); });
    syncStepper(box);
  });

  // ---- Add-participants dialog: showModal gives the backdrop and the focus trap; a native modal dialog
  // only closes with Esc or our buttons, never on a backdrop click, which is what the organizer asked for.
  var modal = document.getElementById('addParticipants');
  if (modal) {
    document.addEventListener('click', function (event) {
      var opener = event.target.closest && event.target.closest('[data-draft-open]');
      if (!opener) return;
      event.preventDefault();
      if (!modal.open) modal.showModal();
      var field = modal.querySelector('[data-filter-q]');
      if (field) field.focus();
    });
    modal.querySelectorAll('[data-draft-close]').forEach(function (button) {
      button.addEventListener('click', function () { modal.close(); });
    });
    // A click on the backdrop lands on the dialog itself: answer with a shake instead of closing.
    modal.addEventListener('click', function (event) {
      if (event.target !== modal || reduce) return;
      modal.classList.remove('shake');
      void modal.offsetWidth;
      modal.classList.add('shake');
    });
  }

  // Add players in place: the row confirms «Añadido ✓», the footer counts follow, and a refusal shows the
  // server's reason in the row instead of a reload. The page behind refreshes once the dialog closes.
  if (modal && window.fetch) {
    var added = 0;
    var counter = modal.querySelector('[data-draft-count]');
    var addedLabel = modal.querySelector('[data-draft-added]');
    var missingLabel = modal.querySelector('[data-draft-missing]');
    // The footer follows every add, single or bulk: participants, «N añadidos ahora» and the teams × 5 gap.
    var countAdded = function (n) {
      added += n;
      var total = (Number(counter && counter.textContent) || 0) + n;
      if (counter) counter.textContent = String(total);
      if (addedLabel) {
        addedLabel.textContent = added + (added === 1 ? ' añadido ahora' : ' añadidos ahora');
        addedLabel.hidden = false;
      }
      if (missingLabel) {
        var needed = Number(missingLabel.getAttribute('data-needed')) || 0;
        var teams = missingLabel.getAttribute('data-teams');
        var diff = needed - total;
        missingLabel.textContent = (diff === 0 ? 'Justo para ' : diff > 0 ? (diff === 1 ? 'Falta 1 para ' : 'Faltan ' + diff + ' para ') : (diff === -1 ? 'Sobra 1 para ' : 'Sobran ' + -diff + ' para ')) + teams + ' × 5';
        missingLabel.className = diff === 0 ? 'ok-text' : 'gold-text';
      }
    };
    var markAdded = function (row) {
      row.classList.add('added');
      var button = row.querySelector('form button');
      if (button) {
        button.textContent = 'Añadido ✓';
        button.disabled = true;
      }
      var note = row.querySelector('[data-draft-added-note]');
      if (note) note.hidden = false;
      var error = row.querySelector('[data-draft-row-error]');
      if (error) error.hidden = true;
    };
    modal.addEventListener('submit', function (event) {
      var form = event.target.closest('form[action$="/participantes"]');
      if (!form) return;
      event.preventDefault();
      var row = form.closest('[data-filter-row]');
      var button = form.querySelector('button');
      var error = row ? row.querySelector('[data-draft-row-error]') : null;
      if (button) {
        if (button.disabled) return;
        button.disabled = true;
      }
      if (error) error.hidden = true;
      var fail = function (message) {
        if (button) button.disabled = false;
        if (error) {
          error.textContent = message;
          error.hidden = false;
        }
      };
      postJson(form.getAttribute('action') + '?json=1', new FormData(form))
        .then(function (result) {
          var data = result.data;
          if (!result.ok || !data || !data.ok) {
            fail((data && data.error) || 'No se pudo añadir. Recarga la página e inténtalo de nuevo.');
            return;
          }
          countAdded(1);
          if (row) markAdded(row);
          else if (button) button.textContent = 'Añadido ✓';
          syncBulk();
        })
        .catch(function () { fail('No hay conexión con el servidor. Inténtalo de nuevo.'); });
    });
    modal.addEventListener('close', function () {
      if (added > 0) window.location.reload();
    });

    // «Añadir los N filtrados» (S12): a confirmation on top of the add dialog lists exactly who will be added;
    // confirming sends them in ONE request. Added rows say «Añadido ✓» and then leave the list; the ones the
    // server refused stay with their reason.
    var bulk = document.getElementById('addBulkConfirm');
    var bulkOpen = modal.querySelector('[data-draft-bulk-open]');
    if (bulk && bulkOpen) {
      var bulkList = bulk.querySelector('[data-bulk-list]');
      var bulkConfirm = bulk.querySelector('[data-bulk-confirm]');
      var bulkError = bulk.querySelector('[data-bulk-error]');
      var pending = [];
      bulkOpen.addEventListener('click', function () {
        pending = bulkRows();
        if (pending.length === 0) return;
        var n = pending.length;
        bulk.querySelectorAll('[data-bulk-count]').forEach(function (node) { node.textContent = String(n); });
        var noun = bulk.querySelector('[data-bulk-noun]');
        if (noun) noun.textContent = n === 1 ? 'jugador' : 'jugadores';
        var mmr = 0;
        bulkList.textContent = '';
        pending.forEach(function (row) {
          mmr += Number(row.getAttribute('data-mmr')) || 0;
          var item = document.createElement('li');
          var name = document.createElement('span');
          name.textContent = row.getAttribute('data-name');
          var value = document.createElement('b');
          value.textContent = fmt(row.getAttribute('data-mmr'));
          item.appendChild(name);
          item.appendChild(value);
          bulkList.appendChild(item);
        });
        var total = bulk.querySelector('[data-bulk-mmr]');
        if (total) total.textContent = fmt(mmr);
        bulkError.hidden = true;
        bulkConfirm.disabled = false;
        bulk.showModal();
        bulkConfirm.focus();
      });
      bulk.querySelectorAll('[data-bulk-close]').forEach(function (button) {
        button.addEventListener('click', function () { bulk.close(); });
      });
      // Like the add dialog, the backdrop only shakes: Esc, ✕ or Cancelar close it.
      bulk.addEventListener('click', function (event) {
        if (event.target !== bulk || reduce) return;
        bulk.classList.remove('shake');
        void bulk.offsetWidth;
        bulk.classList.add('shake');
      });
      bulkConfirm.addEventListener('click', function () {
        if (bulkConfirm.disabled || pending.length === 0) return;
        bulkConfirm.disabled = true;
        bulkError.hidden = true;
        var body = new FormData();
        pending.forEach(function (row) { body.append('playerId', row.getAttribute('data-id')); });
        var rowOf = {};
        pending.forEach(function (row) { rowOf[row.getAttribute('data-id')] = row; });
        postJson(bulk.getAttribute('data-action') + '?json=1', body)
          .then(function (result) {
            var data = result.data;
            if (!result.ok || !data || !data.ok) {
              bulkError.textContent = (data && data.error) || 'No se pudo añadir. Recarga la página e inténtalo de nuevo.';
              bulkError.hidden = false;
              bulkConfirm.disabled = false;
              return;
            }
            bulk.close();
            var done = [];
            (data.added || []).forEach(function (item) {
              var row = rowOf[String(item.id)];
              if (!row) return;
              markAdded(row);
              done.push(row);
            });
            (data.failed || []).forEach(function (item) {
              var row = rowOf[String(item.id)];
              var error = row && row.querySelector('[data-draft-row-error]');
              if (!error) return;
              error.textContent = item.error;
              error.hidden = false;
            });
            if (done.length > 0) countAdded(done.length);
            syncBulk();
            // Leave the confirmation visible for a moment, then drop the added rows from the list.
            window.setTimeout(function () {
              done.forEach(function (row) { row.remove(); });
              applyFilter(modal);
            }, reduce ? 0 : 1400);
          })
          .catch(function () {
            bulkError.textContent = 'No hay conexión con el servidor. Inténtalo de nuevo.';
            bulkError.hidden = false;
            bulkConfirm.disabled = false;
          });
      });
    }
  }

  // ---- Remove dialog in place: the row's ✕ opens the confirmation without changing the URL.
  var removeDialog = document.getElementById('removeTemplate');
  if (removeDialog) {
    var removeForm = removeDialog.querySelector('[data-remove-form]');
    document.addEventListener('click', function (event) {
      var link = event.target.closest && event.target.closest('a[data-remove-player]');
      if (!link) return;
      event.preventDefault();
      removeDialog.querySelectorAll('[data-remove-name]').forEach(function (node) { node.textContent = link.getAttribute('data-remove-name') || ''; });
      removeDialog.querySelectorAll('[data-remove-where]').forEach(function (node) { node.textContent = link.getAttribute('data-remove-where') || ''; });
      removeForm.setAttribute('action', '/admin/t/' + link.getAttribute('data-tid') + '/previa/participantes/' + link.getAttribute('data-remove-player') + '/eliminar');
      removeDialog.showModal();
    });
    removeDialog.querySelectorAll('[data-remove-close]').forEach(function (button) {
      button.addEventListener('click', function () { removeDialog.close(); });
    });
  }

  // ---- Captains: a player can lead one team only, so the other pickers hide whoever is already chosen.
  function syncCaptains() {
    var selects = Array.prototype.slice.call(document.querySelectorAll('select[data-captain-slot]'));
    var owner = {};
    selects.forEach(function (select) { if (select.value) owner[select.value] = select; });
    selects.forEach(function (select) {
      Array.prototype.forEach.call(select.options, function (option) {
        if (option.value) option.disabled = !!owner[option.value] && owner[option.value] !== select;
      });
    });
  }
  syncCaptains();
  // «Elegir ahora» in the checklist opens the picker of the first team without a captain.
  document.addEventListener('click', function (event) {
    var link = event.target.closest && event.target.closest('[data-draft-pick-captain]');
    if (!link) return;
    var select = document.querySelector('select[data-captain-slot="' + link.getAttribute('data-draft-pick-captain') + '"]');
    var trigger = select && select.parentNode.querySelector('.combo-trigger');
    if (!trigger) return;
    event.preventDefault();
    trigger.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
    window.setTimeout(function () { trigger.click(); }, reduce ? 0 : 300);
  });

  // ---- Config autosave (S11): every change posts the settings form as JSON and then refreshes the parts
  // of the page that depend on it (steps, team cards, totals, checklist) from the server-rendered page.
  var settings = document.querySelector('form[data-draft-autosave]');
  var fieldset = settings && settings.querySelector('fieldset');
  if (settings && window.fetch && !(fieldset && fieldset.disabled)) {
    var savedLabel = document.querySelector('[data-draft-saved]');
    var saveError = document.querySelector('[data-draft-save-error]');
    var timer = null;
    var inflight = false;
    var again = false;
    var lastSent = new URLSearchParams(new FormData(settings)).toString();
    var setStatus = function (kind, text) {
      if (!savedLabel) return;
      savedLabel.hidden = false;
      savedLabel.className = 'draft-saved' + (kind ? ' ' + kind : '');
      savedLabel.textContent = text;
    };
    var refresh = function () {
      return fetch(window.location.pathname, { credentials: 'same-origin', headers: { Accept: 'text/html' } })
        .then(function (response) { return response.text(); })
        .then(function (html) {
          var doc = new DOMParser().parseFromString(html, 'text/html');
          if (window.draftCombo) window.draftCombo.close();
          document.querySelectorAll('[data-draft-live]').forEach(function (node) {
            var next = doc.querySelector('[data-draft-live="' + node.getAttribute('data-draft-live') + '"]');
            if (next) node.replaceWith(document.importNode(next, true));
          });
          if (window.draftCombo) window.draftCombo.upgrade(document);
          syncCaptains();
          document.querySelectorAll('[data-filter-scope]').forEach(applyFilter);
        });
    };
    var save = function () {
      var body = new FormData(settings);
      var serial = new URLSearchParams(body).toString();
      if (serial === lastSent) return;
      if (inflight) {
        again = true;
        return;
      }
      inflight = true;
      setStatus('busy', 'Guardando…');
      postJson(settings.getAttribute('action') + '?json=1', body)
        .then(function (result) {
          var data = result.data;
          if (!result.ok || !data || !data.ok) {
            setStatus('err', 'No se guardó');
            if (saveError) {
              saveError.textContent = (data && data.error) || 'No se pudo guardar. Recarga la página e inténtalo de nuevo.';
              saveError.hidden = false;
            }
            return null;
          }
          lastSent = serial;
          var at = data.savedAt ? new Date(data.savedAt) : new Date();
          setStatus('', 'Guardado · ' + at.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit', hour12: false }));
          if (saveError) saveError.hidden = true;
          return refresh();
        })
        .catch(function () {
          setStatus('err', 'Sin conexión');
          if (saveError) {
            saveError.textContent = 'No hay conexión con el servidor: el cambio no se guardó.';
            saveError.hidden = false;
          }
        })
        .then(function () {
          inflight = false;
          if (again) {
            again = false;
            save();
          }
        });
    };
    var schedule = function (delay) {
      window.clearTimeout(timer);
      timer = window.setTimeout(save, delay);
    };
    settings.addEventListener('change', function (event) {
      if (event.target.matches('select[data-captain-slot]')) syncCaptains();
      schedule(event.target.matches('select') ? 0 : 300);
    });
    settings.addEventListener('input', function (event) {
      if (event.target.matches('input[name="teams"],input[name="mmrCap"]')) schedule(700);
    });
    settings.addEventListener('submit', function (event) {
      event.preventDefault();
      schedule(0);
    });
  }

  // ---- Board: copy the public link.
  document.querySelectorAll('[data-draft-copy]').forEach(function (button) {
    button.addEventListener('click', function () {
      var url = window.location.origin + button.getAttribute('data-draft-copy');
      var done = function () {
        button.textContent = 'Copiado ✓';
        button.classList.add('copied');
        window.setTimeout(function () {
          button.textContent = 'Copiar';
          button.classList.remove('copied');
        }, 1600);
      };
      if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, function () { window.prompt('Copia el link público:', url); });
      else window.prompt('Copia el link público:', url);
    });
  });

  // ---- «Invalidar ronda N» (board and turn screen): the submit stays disabled until the typed text names that
  // round; the server checks it again. The dialog lives on whichever screen is open, never both.
  (function () {
    var dialog = document.getElementById('draftInvalidateRound');
    if (!dialog) return;
    var field = dialog.querySelector('[data-draft-round-word]');
    var confirm = dialog.querySelector('[data-draft-round-button]');
    var word = field ? field.getAttribute('data-draft-round-word') : '';
    document.querySelectorAll('[data-draft-round-open]').forEach(function (button) {
      button.addEventListener('click', function () {
        if (field) field.value = '';
        if (confirm) confirm.disabled = true;
        dialog.showModal();
        if (field) field.focus();
      });
    });
    dialog.querySelectorAll('[data-draft-round-close]').forEach(function (button) {
      button.addEventListener('click', function () { dialog.close(); });
    });
    if (field && confirm) {
      field.addEventListener('input', function () {
        confirm.disabled = field.value.trim().replace(/\s+/g, ' ').toUpperCase() !== word;
      });
    }
  })();

  // ---- Full-screen turn by rounds ---------------------------------------------------------------------
  // The wheel or the reverse queue (the kind is chosen per round from round 2, L42), the round grid and the
  // scalable picker. A spin
  // happens in place: the server picks the team, the wheel lands on it and the page fills the winner without
  // navigating. Assigning, invalidating and SALTAR are ordinary form posts.
  var turn = document.querySelector('.draft-turn');
  if (!turn) return;
  var cap = Number(turn.getAttribute('data-cap')) || 0;
  var wheel = turn.querySelector('[data-wheel]');
  var disc = turn.querySelector('#draftDisc');
  var count = wheel ? Number(wheel.getAttribute('data-count')) || 2 : 2;
  var labelR = wheel ? Number(wheel.getAttribute('data-label-r')) || 172 : 172;
  var hub = turn.querySelector('[data-wheel-hub]');
  var hubKicker = turn.querySelector('[data-wheel-kicker]');
  var win = turn.querySelector('[data-wheel-win]');
  var labels = Array.prototype.slice.call(turn.querySelectorAll('[data-wheel-label]'));
  var stage = turn.querySelector('.draft-stage');
  var roundNo = Number(turn.getAttribute('data-round')) || 1;
  var turnNo = Number(turn.getAttribute('data-turn-no')) || 1;
  var spins = Number(turn.getAttribute('data-spins')) || 1;
  // Sound, confetti and the spin itself come from the shared wheel kit (the seeding of the playoff uses it too).
  var kit = window.draftWheelKit;
  var wheelCtl = kit.wheel({ root: turn, disc: disc, labels: labels, count: count, labelR: labelR, hub: hub, hubKicker: hubKicker, win: win });
  var unlockAudio = kit.unlockAudio;
  var chime = kit.chime;
  var hubSize = kit.hubSize;
  // The slot always comes from the server, which only draws teams still to pick in the round: a hatched slice is
  // never a target.
  function spinTo(slot, done) { wheelCtl.spinTo(slot, done); }
  function confetti(color) { kit.confetti(color, wheel); }

  // Team details for a slot: the server-rendered list, with the spin answer on top when it has them. `name` is
  // what the previa calls the team: its captain, or «Team ?» (the letters are reserved for the playoff, L42).
  function teamInfo(slot, fromServer) {
    var row = turn.querySelector('[data-turn-teams] [data-slot="' + slot + '"]');
    var info = {
      slot: slot,
      name: row ? row.getAttribute('data-name') : 'Team ?',
      captain: row ? row.getAttribute('data-captain') : '',
      avg: row ? row.getAttribute('data-avg') : '',
      mmr: row ? Number(row.getAttribute('data-mmr')) || 0 : 0,
      size: row ? Number(row.getAttribute('data-size')) || 0 : 0,
      left: row ? Number(row.getAttribute('data-left')) || 0 : 0,
      color: row ? row.getAttribute('data-color') : ''
    };
    if (fromServer) {
      if (fromServer.name) info.name = fromServer.name;
      if (fromServer.captain) info.captain = fromServer.captain;
      if (typeof fromServer.mmr === 'number') info.mmr = fromServer.mmr;
      if (fromServer.average === null) info.avg = 'Prom. —';
      else if (typeof fromServer.average === 'number') info.avg = 'Prom. ' + fmt(fromServer.average);
    }
    return info;
  }

  // ---- Picker: search (name or Dota alias, accent-insensitive), role chips, «Solo los que entran en el tope»,
  // sort, counter, selected row, fit tags and the cap line; the over-cap dialog before an assignment past it.
  var picker = turn.querySelector('form[data-draft-assign]');
  var overInput = picker && picker.querySelector('[data-draft-over]');
  var assignButton = picker && picker.querySelector('[data-draft-assign-button]');
  var overDialog = document.getElementById('draftOverCap');
  var list = picker && picker.querySelector('[data-draft-options]');
  var rows = list ? Array.prototype.slice.call(list.querySelectorAll('[data-pk-row]')) : [];
  var query = picker && picker.querySelector('[data-pk-q]');
  var fitSwitch = picker && picker.querySelector('[data-pk-fit]');
  var countLabel = picker && picker.querySelector('[data-pk-count]');
  var emptyNote = picker && picker.querySelector('[data-pk-empty]');
  function selected() {
    var radio = picker && picker.querySelector('input[name="playerId"]:checked');
    return radio ? radio.closest('[data-pk-row]') : null;
  }
  function teamMmr() { return picker ? Number(picker.getAttribute('data-team-mmr')) || 0 : 0; }
  function teamLabel() { return picker ? picker.getAttribute('data-team-name') || '' : ''; }
  function fits(row) { return teamMmr() + Number(row.getAttribute('data-mmr')) <= cap; }
  function refreshFits() {
    var base = teamMmr();
    rows.forEach(function (row) {
      var fit = row.querySelector('[data-fit]');
      if (!fit) return;
      var excess = base + Number(row.getAttribute('data-mmr')) - cap;
      fit.className = 'ft ' + (excess > 0 ? 'fout' : 'fin');
      fit.textContent = excess > 0 ? '+' + fmt(excess) + ' sobre tope' : 'entra · sobran ' + fmt(-excess);
    });
  }
  function updatePreview() {
    if (!picker) return;
    var option = selected();
    var base = teamMmr();
    var mmr = option ? Number(option.getAttribute('data-mmr')) || 0 : 0;
    var name = option ? option.getAttribute('data-name') : '';
    var total = base + mmr;
    var excess = total - cap;
    var set = function (selector, text) { var node = picker.querySelector(selector); if (node) node.textContent = text; };
    set('[data-pv-base]', fmt(base));
    set('[data-pv-player]', option ? name + ' ' + fmt(mmr) : '—');
    set('[data-pv-total]', fmt(total));
    var verdict = picker.querySelector('[data-pv-verdict]');
    if (verdict) {
      verdict.textContent = option ? (excess > 0 ? 'Se pasa por ' + fmt(excess) + ' · pide confirmación' : 'Entra · sobran ' + fmt(-excess)) : 'Elige un jugador de la lista.';
      verdict.className = 'verdict ' + (option ? (excess > 0 ? 'bad-text' : 'ok-text') : 'muted');
    }
    if (assignButton) {
      assignButton.disabled = !option;
      var andGo = picker.getAttribute('data-direct') === '1';
      assignButton.textContent = option
        ? 'Asignar ' + name + ' a ' + teamLabel() + (andGo ? ' y seguir' : '') + (excess > 0 ? '…' : '')
        : 'Asignar a ' + teamLabel();
    }
  }
  function choose(row, focus) {
    var radio = row && row.querySelector('input[name="playerId"]');
    if (!radio) return;
    radio.checked = true;
    if (focus) radio.focus();
    // Keep the chosen row in view inside the scrolling list.
    var top = row.offsetTop - list.offsetTop;
    if (top < list.scrollTop || top + row.offsetHeight > list.scrollTop + list.clientHeight) list.scrollTop = Math.max(0, top - 6);
  }
  function applyPicker() {
    if (!picker) return;
    var needle = fold(query ? query.value : '');
    var role = '';
    picker.querySelectorAll('[data-pk-role][aria-pressed="true"]').forEach(function (chip) { role = chip.getAttribute('data-pk-role'); });
    var onlyFit = !!fitSwitch && fitSwitch.getAttribute('aria-checked') === 'true';
    var roleChip = role === '' ? null : picker.querySelector('[data-pk-role="' + role + '"]');
    var roleText = roleChip ? roleChip.textContent.trim() : '';
    var shown = 0;
    var fitting = 0;
    rows.forEach(function (row) {
      var fit = fits(row);
      if (fit) fitting += 1;
      var hit = (needle === '' || fold(row.getAttribute('data-q')).indexOf(needle) !== -1) &&
        (role === '' || (' ' + row.getAttribute('data-roles') + ' ').indexOf(' ' + role + ' ') !== -1) &&
        (!onlyFit || fit);
      row.hidden = !hit;
      if (hit) shown += 1;
      row.querySelectorAll('.draft-role').forEach(function (chip) {
        chip.classList.toggle('hit', roleText !== '' && chip.textContent.trim() === roleText);
      });
    });
    if (countLabel) {
      countLabel.textContent = '';
      var bold = function (text) { var b = document.createElement('b'); b.textContent = text; countLabel.appendChild(b); };
      bold(String(rows.length));
      countLabel.appendChild(document.createTextNode(rows.length === 1 ? ' libre · ' : ' libres · '));
      bold(String(fitting));
      countLabel.appendChild(document.createTextNode(fitting === 1 ? ' entra' : ' entran'));
      if (shown !== rows.length) {
        countLabel.appendChild(document.createTextNode(' · '));
        bold(String(shown));
        countLabel.appendChild(document.createTextNode(' en la lista'));
      }
    }
    if (emptyNote) emptyNote.hidden = shown > 0 || rows.length === 0;
    // A hidden row cannot stay chosen: the first visible one takes its place (or nobody when none is left).
    var current = selected();
    if (!current || current.hidden) {
      var firstShown = rows.filter(function (row) { return !row.hidden; })[0];
      if (current) current.querySelector('input[name="playerId"]').checked = false;
      if (firstShown) choose(firstShown, false);
    }
    updatePreview();
  }
  function sortRows(by) {
    rows.sort(function (a, b) {
      if (by === 'name') return a.getAttribute('data-name').localeCompare(b.getAttribute('data-name'), 'es', { sensitivity: 'base' });
      return Number(b.getAttribute('data-mmr')) - Number(a.getAttribute('data-mmr')) || a.getAttribute('data-name').localeCompare(b.getAttribute('data-name'), 'es');
    });
    rows.forEach(function (row) { list.appendChild(row); });
    var current = selected();
    if (current && !current.hidden) choose(current, false);
  }
  if (picker) {
    picker.addEventListener('change', function (event) {
      if (event.target.name === 'playerId') updatePreview();
    });
    if (query) query.addEventListener('input', applyPicker);
    picker.addEventListener('click', function (event) {
      var chip = event.target.closest('[data-pk-role]');
      if (chip) {
        picker.querySelectorAll('[data-pk-role]').forEach(function (other) { other.setAttribute('aria-pressed', String(other === chip)); });
        applyPicker();
        return;
      }
      var sort = event.target.closest('[data-pk-sort]');
      if (sort) {
        picker.querySelectorAll('[data-pk-sort]').forEach(function (other) { other.setAttribute('aria-pressed', String(other === sort)); });
        sortRows(sort.getAttribute('data-pk-sort'));
        return;
      }
      if (event.target.closest('[data-pk-fit]')) {
        fitSwitch.setAttribute('aria-checked', String(fitSwitch.getAttribute('aria-checked') !== 'true'));
        applyPicker();
        return;
      }
      if (event.target.closest('[data-pk-clear]')) {
        if (query) query.value = '';
        picker.querySelectorAll('[data-pk-role]').forEach(function (other) { other.setAttribute('aria-pressed', String(other.getAttribute('data-pk-role') === '')); });
        if (fitSwitch) fitSwitch.setAttribute('aria-checked', 'false');
        applyPicker();
        if (query) query.focus();
      }
    });
    refreshFits();
    applyPicker();
  }

  function fillOverCap(option) {
    if (!overDialog) return;
    var base = teamMmr();
    var mmr = Number(option.getAttribute('data-mmr')) || 0;
    var name = option.getAttribute('data-name');
    var total = base + mmr;
    var excess = total - cap;
    var size = picker ? Number(picker.getAttribute('data-team-size')) || 0 : 0;
    var team = teamLabel();
    var set = function (selector, text) { overDialog.querySelectorAll(selector).forEach(function (node) { node.textContent = text; }); };
    set('[data-oc-team]', team);
    set('[data-oc-excess]', fmt(excess));
    set('[data-oc-base]', fmt(base));
    set('[data-oc-base-l]', team + ' hoy (' + size + (size === 1 ? ' jugador)' : ' jugadores)'));
    set('[data-oc-mmr]', fmt(mmr));
    set('[data-oc-player-l]', [name, option.getAttribute('data-medal'), option.getAttribute('data-role-text')].filter(Boolean).join(' · '));
    set('[data-oc-total]', fmt(total));
    set('[data-oc-total-l]', 'total con ' + name);
    set('[data-oc-cap-l]', 'tope → exceso ' + fmt(excess));
    // The big bar runs to a round number past the total, so the cap line and the excess both show.
    var max = Math.ceil((Math.max(total, cap) * 1.1) / 1000) * 1000;
    var share = function (value) { return ((Math.max(0, value) / max) * 100).toFixed(2) + '%'; };
    var bar = overDialog.querySelector('[data-oc-bar]');
    if (bar) bar.setAttribute('aria-label', fmt(total) + ' sobre un tope de ' + fmt(cap));
    var b1 = overDialog.querySelector('[data-oc-b1]');
    var b2 = overDialog.querySelector('[data-oc-b2]');
    var b3 = overDialog.querySelector('[data-oc-b3]');
    var line = overDialog.querySelector('[data-oc-capl]');
    var color = (stage && getComputedStyle(stage).getPropertyValue('--tc')) || 'var(--gold)';
    if (b1) b1.setAttribute('style', 'left:0;width:' + share(Math.min(base, cap)) + ';background:' + color);
    if (b2) b2.setAttribute('style', 'left:' + share(Math.min(base, cap)) + ';width:' + share(Math.max(0, cap - base)) + ';background:var(--gold)');
    if (b3) b3.setAttribute('style', 'left:' + share(cap) + ';width:' + share(total - cap) + ';background:var(--loss)');
    if (line) line.style.left = share(cap);
    set('[data-oc-max]', fmt(max));
    // Free players that keep the team within the cap, best first: one click picks them instead.
    var alt = overDialog.querySelector('[data-oc-alt]');
    if (alt) {
      alt.textContent = '';
      var fitting = rows
        .filter(function (other) { return base + Number(other.getAttribute('data-mmr')) <= cap; })
        .sort(function (a, b) { return Number(b.getAttribute('data-mmr')) - Number(a.getAttribute('data-mmr')); })
        .slice(0, 4);
      var label = document.createElement('span');
      label.className = 'muted';
      label.textContent = fitting.length > 0 ? 'Entran en el tope:' : 'Ningún libre entra en el tope: cualquier elección lo pasa.';
      alt.appendChild(label);
      fitting.forEach(function (other) {
        var button = document.createElement('button');
        button.type = 'button';
        var otherMmr = Number(other.getAttribute('data-mmr'));
        button.appendChild(document.createTextNode(other.getAttribute('data-name') + ' ' + fmt(otherMmr) + ' '));
        var small = document.createElement('small');
        small.textContent = 'sobran ' + fmt(cap - base - otherMmr);
        button.appendChild(small);
        button.addEventListener('click', function () {
          other.hidden = false;
          overDialog.close();
          choose(other, true);
          updatePreview();
        });
        alt.appendChild(button);
      });
    }
  }
  // ---- T28 · the pick moment, before the POST: the chosen row lights up in the team colour and a copy of it flies
  // to the team's cell (the grid's «Eligiendo» cell, the next roster slot of a direct assignment, or its strip card).
  // The form submits when the copy lands, or at once with reduced motion or without a target: the POST and its
  // redirect stay the only source of the pick, the flight is decoration and a timer submits even if it stalls.
  var FLIGHT_MS = 450;
  var sending = false;
  function flightTarget() {
    var slot = Number(turn.getAttribute('data-pending')) || 0;
    return turn.querySelector('[data-fly-target]') ||
      (slot ? turn.querySelector('[data-grid-cur="' + slot + '"]') : null) ||
      (slot ? turn.querySelector('[data-strip-slot="' + slot + '"]') : null);
  }
  function flyThenSubmit(option) {
    if (sending) return;
    sending = true;
    var send = function () { HTMLFormElement.prototype.submit.call(picker); };
    var colour = stage ? getComputedStyle(stage).getPropertyValue('--tc').trim() : '';
    if (option && colour) option.style.setProperty('--tc', colour);
    if (option) option.classList.add('pk-joining');
    var target = flightTarget();
    if (reduce || !option || !target || typeof option.animate !== 'function') {
      send();
      return;
    }
    var from = option.getBoundingClientRect();
    var to = target.getBoundingClientRect();
    if (!from.width || !to.width) {
      send();
      return;
    }
    // The copy keeps the row's name and MMR and morphs its box into the target's: a row ten times wider than a
    // grid cell would shrink to an unreadable line with a plain scale.
    var ghost = option.cloneNode(true);
    ghost.querySelectorAll('input').forEach(function (node) { node.remove(); });
    ['data-pk-row', 'data-id', 'data-q'].forEach(function (name) { ghost.removeAttribute(name); });
    ghost.className = 'draft-pkrow draft-flyer';
    ghost.setAttribute('aria-hidden', 'true');
    if (colour) ghost.style.setProperty('--tc', colour);
    turn.appendChild(ghost);
    var box = function (rect) {
      return { left: rect.left + 'px', top: rect.top + 'px', width: rect.width + 'px', height: rect.height + 'px' };
    };
    var start = box(from);
    var end = box(to);
    var middle = box({
      left: from.left + (to.left - from.left) * 0.5,
      top: Math.min(from.top, to.top) + (Math.abs(to.top - from.top) * 0.5) - 36,
      width: from.width + (to.width - from.width) * 0.6,
      height: Math.max(from.height, to.height)
    });
    Object.keys(start).forEach(function (key) { ghost.style[key] = start[key]; });
    var landed = false;
    var land = function () {
      if (landed) return;
      landed = true;
      target.classList.add('fly-hit');
      send();
    };
    try {
      start.opacity = 1;
      middle.opacity = 1;
      middle.offset = 0.5;
      end.opacity = 0.9;
      var flight = ghost.animate([start, middle, end], { duration: FLIGHT_MS, easing: 'cubic-bezier(.45,0,.25,1)', fill: 'forwards' });
      flight.onfinish = land;
    } catch (error) {
      land();
      return;
    }
    window.setTimeout(land, FLIGHT_MS + 250);
  }

  if (picker) {
    picker.addEventListener('submit', function (event) {
      var option = selected();
      if (!option || sending) {
        event.preventDefault();
        return;
      }
      var over = teamMmr() + Number(option.getAttribute('data-mmr')) > cap;
      if (over && overInput && overInput.disabled && overDialog && typeof overDialog.showModal === 'function') {
        event.preventDefault();
        fillOverCap(option);
        overDialog.showModal();
        var other = overDialog.querySelector('[data-oc-other]');
        if (other) other.focus();
        return;
      }
      event.preventDefault();
      if (assignButton) {
        assignButton.disabled = true;
        assignButton.classList.add('is-busy');
      }
      flyThenSubmit(option);
    });
  }
  if (overDialog) {
    var force = overDialog.querySelector('[data-oc-force]');
    var other = overDialog.querySelector('[data-oc-other]');
    if (force) {
      force.addEventListener('click', function () {
        if (overInput) overInput.disabled = false;
        overDialog.close();
        if (assignButton) {
          assignButton.disabled = true;
          assignButton.classList.add('is-busy');
        }
        flyThenSubmit(selected());
      });
    }
    if (other) {
      other.addEventListener('click', function () {
        overDialog.close();
        var radio = picker && picker.querySelector('input[name="playerId"]:checked');
        if (radio) radio.focus();
      });
    }
  }

  // ---- Reveal: fill the picker head, the grid cell and the strip with the drawn team; no reload.
  var idleCard = turn.querySelector('[data-turn-idle]');
  var errorBox = turn.querySelector('[data-turn-error]');
  var spinForm = turn.querySelector('form[data-draft-spin]');
  var spinButton = turn.querySelector('[data-draft-spin-button]');
  var ordinal = function (n) { return n + '.º'; };

  function reveal(info) {
    turn.setAttribute('data-pending', String(info.slot));
    if (info.color) {
      if (stage) stage.style.setProperty('--tc', info.color);
      if (wheel) wheel.style.setProperty('--tc', info.color);
    }
    if (hub) {
      hub.textContent = info.name;
      hub.setAttribute('font-size', hubSize(info.name));
    }
    if (hubKicker) hubKicker.textContent = 'Salió';
    var slice = turn.querySelector('[data-slice="' + info.slot + '"]');
    if (win && slice) win.setAttribute('d', slice.getAttribute('d'));
    var each = function (selector, fn) { turn.querySelectorAll(selector).forEach(fn); };
    each('[data-turn-kicker]', function (node) { node.textContent = 'Salió · giro ' + turnNo + ' de ' + spins + ' · ronda ' + roundNo; });
    each('[data-turn-name]', function (node) { node.textContent = info.name; });
    each('[data-turn-captain]', function (node) { node.textContent = info.captain || 'Sin capitán'; });
    each('[data-turn-avg]', function (node) { node.textContent = info.avg || ''; });
    each('[data-turn-mmr]', function (node) { node.textContent = fmt(info.mmr); });
    var left = cap - info.mmr;
    each('[data-turn-rem]', function (node) {
      node.textContent = left >= 0 ? fmt(left) : '+' + fmt(-left);
      node.classList.toggle('over', left < 0);
    });
    each('[data-turn-reml]', function (node) { node.textContent = left >= 0 ? 'le quedan' : 'sobre tope'; });
    each('[data-turn-size]', function (node) { node.textContent = info.size + '/5'; });
    // The waiting cell of the round grid becomes the «Eligiendo» cell of the drawn team.
    var cell = turn.querySelector('[data-grid-cur="' + info.slot + '"]');
    if (cell) {
      cell.className = 'now' + (reduce ? '' : ' fresh');
      if (info.color) cell.style.setProperty('--tc', info.color);
      cell.textContent = 'Eligiendo';
      var sub = document.createElement('span');
      sub.textContent = ordinal(turnNo) + ' · salió';
      cell.appendChild(sub);
    }
    each('[data-strip-slot]', function (node) {
      if (Number(node.getAttribute('data-strip-slot')) !== info.slot) return;
      node.classList.add('now');
      var tag = node.querySelector('[data-strip-tag]');
      if (tag) {
        tag.className = 'tag gold-text';
        tag.textContent = 'eligiendo · ' + ordinal(turnNo);
      }
    });
    if (picker) {
      picker.setAttribute('data-team-mmr', String(info.mmr));
      picker.setAttribute('data-team-name', info.name);
      picker.setAttribute('data-team-size', String(info.size));
      if (info.color) picker.style.setProperty('--tc', info.color);
      picker.hidden = false;
      refreshFits();
      applyPicker();
      var name = picker.querySelector('.pk-name');
      if (name && !reduce) {
        name.classList.remove('reveal');
        void name.offsetWidth;
        name.classList.add('reveal');
      }
    }
    if (spinButton) {
      spinButton.disabled = true;
      spinButton.textContent = spinButton.getAttribute('data-label') || 'Girar';
      spinButton.title = 'Asigna al jugador o invalida el giro para volver a girar';
    }
    if (errorBox) errorBox.hidden = true;
    if (idleCard) idleCard.hidden = true;
    confetti(info.color);
    chime();
  }

  var pending = Number(turn.getAttribute('data-pending')) || 0;
  if (disc && pending > 0 && turn.getAttribute('data-animate') === '1') {
    // The no-fetch path (?giro=1): the result is already saved, hide it until the wheel lands.
    if (picker) picker.hidden = true;
    if (idleCard) idleCard.hidden = false;
    window.requestAnimationFrame(function () {
      spinTo(pending, function () { reveal(teamInfo(pending, null)); });
    });
  }

  // ---- T28 · the pick moment, after the redirect: the server marks the pick just made (`?nuevo=`, only when it is
  // still the latest) on its grid cell, its strip card and the notice. The pick is already stored; this only plays.
  var pickNotice = turn.querySelector('[data-pick-notice]');
  if (pickNotice) {
    // A reload or a shared URL must not replay it: drop `nuevo` first, before anything can interrupt the moment.
    try {
      var here = new URL(window.location.href);
      if (here.searchParams.has('nuevo')) {
        here.searchParams.delete('nuevo');
        window.history.replaceState(window.history.state, '', here.pathname + here.search + here.hash);
      }
    } catch (error) { /* an old browser keeps the parameter: the moment just replays */ }
    var freshCell = turn.querySelector('[data-fresh-cell]');
    if (freshCell) {
      freshCell.classList.add('pick-mark');
      if (!reduce) freshCell.classList.add('pick-in');
    }
    var freshCard = turn.querySelector('[data-fresh-strip]');
    if (freshCard) {
      freshCard.classList.add('pick-mark');
      if (!reduce) {
        freshCard.classList.add('pick-hl');
        countUp(freshCard);
      }
      window.setTimeout(function () { freshCard.classList.remove('pick-mark', 'pick-hl'); }, reduce ? 2200 : 2800);
    }
    kit.pickSound();
    pickNotice.hidden = false;
    pickNotice.classList.add(reduce ? 'quick' : 'play');
    window.setTimeout(function () { pickNotice.hidden = true; }, reduce ? 1100 : 1800);
  }

  // The strip card goes from the team before the pick to the team after it: total, «quedan» (or the excess) and
  // average count up together while the budget bar grows. The server already rendered the final values.
  function countUp(card) {
    var fromMmr = Number(card.getAttribute('data-from-mmr')) || 0;
    var toMmr = Number(card.getAttribute('data-to-mmr')) || 0;
    var fromAvgText = card.getAttribute('data-from-avg');
    var toAvgText = card.getAttribute('data-to-avg');
    var toAvg = toAvgText ? Number(toAvgText) : null;
    var fromAvg = fromAvgText ? Number(fromAvgText) : toAvg;
    var total = card.querySelector('[data-strip-total]');
    var left = card.querySelector('[data-strip-left]');
    var avg = card.querySelector('[data-strip-avg]');
    var bar = card.querySelector('.draft-bar > i');
    var COUNT_MS = 900;
    var paint = function (k) {
      var mmr = Math.round(fromMmr + (toMmr - fromMmr) * k);
      if (total) total.textContent = fmt(mmr);
      if (left) left.textContent = mmr > cap ? '+' + fmt(mmr - cap) : 'quedan ' + fmt(cap - mmr);
      if (avg && toAvg !== null) avg.textContent = 'Prom. ' + fmt(Math.round(fromAvg + (toAvg - fromAvg) * k));
    };
    paint(0);
    if (bar && cap > 0) {
      var finalWidth = bar.style.width;
      bar.style.transition = 'none';
      bar.style.width = Math.min(100, (fromMmr / cap) * 100).toFixed(1) + '%';
      void bar.offsetWidth;
      bar.style.transition = 'width ' + COUNT_MS + 'ms cubic-bezier(.2,.7,.2,1)';
      bar.style.width = finalWidth;
    }
    var began = null;
    var frame = function (now) {
      if (began === null) began = now;
      var t = Math.min(1, (now - began) / COUNT_MS);
      paint(1 - Math.pow(1 - t, 3));
      if (t < 1) window.requestAnimationFrame(frame);
    };
    window.requestAnimationFrame(frame);
  }

  var sound = turn.querySelector('[data-draft-sound]');
  if (sound) {
    var paint = function () {
      var muted = kit.isMuted();
      sound.setAttribute('aria-pressed', String(!muted));
      sound.setAttribute('aria-label', muted ? 'Sonido del sorteo: no' : 'Sonido del sorteo: sí');
      sound.title = muted ? 'Sonido del sorteo: no' : 'Sonido del sorteo: sí';
    };
    paint();
    sound.addEventListener('click', function () {
      kit.setMuted(!kit.isMuted());
      paint();
    });
  }

  // Spin in place: ask the server for the winner, animate to it, then reveal the picker. Errors stay on
  // screen; the button comes back so the organizer can retry.
  if (spinForm && disc && window.fetch) {
    spinForm.addEventListener('submit', function (event) {
      event.preventDefault();
      if (spinButton && spinButton.disabled) return;
      unlockAudio();
      if (spinButton) {
        spinButton.disabled = true;
        spinButton.textContent = 'Girando…';
      }
      if (errorBox) errorBox.hidden = true;
      var fail = function (message) {
        if (errorBox) {
          errorBox.textContent = message;
          errorBox.hidden = false;
        }
        if (spinButton) {
          spinButton.disabled = false;
          spinButton.textContent = spinButton.getAttribute('data-label') || 'Girar';
        }
      };
      postJson(spinForm.getAttribute('action') + '?json=1', null)
        .then(function (result) {
          var data = result.data;
          if (!result.ok || !data || data.ok === false || !data.slot) {
            fail((data && data.error) || 'No se pudo girar la ruleta. Recarga la página e inténtalo de nuevo.');
            return;
          }
          // A turn without a draw (the last of the round, a reverse round) has nothing to animate: the screen
          // reloads on it, with no spin running.
          if (data.direct) {
            window.location.assign(window.location.pathname + '?pantalla=1');
            return;
          }
          var slot = Number(data.slot);
          spinTo(slot, function () { reveal(teamInfo(slot, data.team)); });
        })
        .catch(function () { fail('No hay conexión con el servidor. Inténtalo de nuevo.'); });
    });
  }

  // Typed-word dialogs: INVALIDAR (wheel rounds) and SALTAR (the contingency of a reverse round). The submit
  // stays disabled until the word matches; the server checks it again.
  function wordDialog(dialog, openSelector, closeSelector, wordSelector, buttonSelector, word) {
    if (!dialog) return;
    var field = dialog.querySelector(wordSelector);
    var confirm = dialog.querySelector(buttonSelector);
    turn.querySelectorAll(openSelector).forEach(function (button) {
      button.addEventListener('click', function () {
        if (field) field.value = '';
        if (confirm) confirm.disabled = true;
        dialog.showModal();
        if (field) field.focus();
      });
    });
    dialog.querySelectorAll(closeSelector).forEach(function (button) {
      button.addEventListener('click', function () { dialog.close(); });
    });
    if (field && confirm) {
      field.addEventListener('input', function () {
        confirm.disabled = field.value.trim().toUpperCase() !== word;
      });
    }
  }
  wordDialog(document.getElementById('draftInvalidate'), '[data-draft-invalidate-open]', '[data-draft-invalidate-close]', '[data-draft-word]', '[data-draft-invalidate-button]', 'INVALIDAR');
  wordDialog(document.getElementById('draftSkip'), '[data-draft-skip-open]', '[data-draft-skip-close]', '[data-draft-skip-word]', '[data-draft-skip-button]', 'SALTAR');
})();
// Seeding of the playoff after the previa (S13, design/siembra-playoff 01/03/04). Every action works as a plain form
// post; with JavaScript nothing navigates: a free letter opens its stage in place, a spin asks the server for the
// draw (?json=1), the shared previa wheel lands on it and reveals it, and the screen content is then refreshed from
// the server-rendered page. Assign by hand and «Quitar» post in place too.
(function () {
  var kit = window.draftWheelKit;
  if (!kit || !document.querySelector('[data-seed-page]')) return;
  var current = function () { return document.querySelector('[data-seed-page]'); };
  var stageOf = function () { var page = current(); return page && page.querySelector('[data-seed-stage]'); };
  var each = function (root, selector, fn) { Array.prototype.forEach.call(root.querySelectorAll(selector), fn); };
  var escapeHtml = function (text) {
    return String(text).replace(/[&<>"]/g, function (ch) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[ch]; });
  };
  var postForm = function (form) {
    return fetch(form.getAttribute('action') + '?json=1', {
      method: 'POST',
      body: new URLSearchParams(new FormData(form)),
      credentials: 'same-origin',
      headers: { Accept: 'application/json' }
    }).then(function (response) {
      return response.json().then(
        function (data) { return { ok: response.ok, data: data }; },
        function () { return { ok: false, data: null }; }
      );
    });
  };
  var colorOf = function (slot) {
    var node = current() && current().querySelector('[data-seed-strip="' + slot + '"]');
    return (node && node.style.getPropertyValue('--tc')) || 'var(--gold)';
  };
  var say = function (text) {
    var live = current() && current().querySelector('[data-seed-live]');
    if (!live) return;
    live.textContent = '';
    window.setTimeout(function () { live.textContent = text; }, 30);
  };

  // ---- The bracket is laid out at the artboard size: zoom it to the card (zoom keeps the layout and the tooltips).
  function fit() {
    var page = current();
    if (!page) return;
    each(page, '[data-seed-fit]', function (body) {
      var bk = body.querySelector('.seed-bk');
      if (!bk) return;
      var w = Number(bk.getAttribute('data-w')) || 930;
      var h = Number(bk.getAttribute('data-h')) || 560;
      var scale = Math.min(body.clientWidth / w, body.clientHeight / h, 1.35);
      if (!(scale > 0)) return;
      bk.style.zoom = String(scale);
      body.classList.add('fit');
    });
  }

  // ---- Refresh in place: the server renders the new state; the page swaps it without navigating.
  function refresh(message, after) {
    return fetch(window.location.pathname, { credentials: 'same-origin', headers: { Accept: 'text/html' } })
      .then(function (response) { return response.text().then(function (html) { return { response: response, html: html }; }); })
      .then(function (result) {
        var doc = new DOMParser().parseFromString(result.html, 'text/html');
        var fresh = doc.querySelector('[data-seed-page]');
        // Seeding confirmed elsewhere, previa reopened…: the server answered another screen, follow it.
        if (!fresh) {
          window.location.assign(result.response.url || window.location.pathname);
          return;
        }
        var old = current();
        var toast = old.parentNode && old.parentNode.querySelector(':scope > .flash');
        if (toast) toast.remove();
        old.replaceWith(document.importNode(fresh, true));
        if (message) {
          var res = current().querySelector('[data-seed-res]');
          if (res) res.innerHTML = message;
        }
        fit();
        if (after) after();
      })
      .catch(function () { window.location.reload(); });
  }

  function placedMessage(data) {
    var text = '<b style="color:' + colorOf(data.slot) + '">' + escapeHtml(data.captain) + '</b> → lugar <b>' + escapeHtml(data.letter) + '</b> · ' + escapeHtml(data.fate);
    if (data.auto) {
      text += '<span class="auto">Solo quedaba ' + escapeHtml(data.auto.captain) + ': entró solo en ' + escapeHtml(data.auto.letter) + ', sin girar.</span>';
    }
    return text;
  }
  function markFresh(letters) {
    letters.forEach(function (letter) {
      var seat = current().querySelector('.seat[data-seed-letter="' + letter + '"]');
      if (seat && !kit.reduce) seat.classList.add('fresh');
    });
  }

  // ---- Stage of one letter (04) -----------------------------------------------------------------------------
  var openLetter = null;
  var wheelCtl = null;
  var revealed = null; // the placement shown in the stage: closing refreshes the page
  var lastFocus = null;

  function setLetter(stage, letter) {
    var fates = {};
    try { fates = JSON.parse(stage.getAttribute('data-fates') || '{}'); } catch (error) { /* keep the rendered text */ }
    each(stage, '[data-seed-l]', function (node) { node.textContent = letter; });
    each(stage, '[data-seed-letter-input]', function (input) { input.value = letter; });
    var fate = fates[letter];
    if (fate) {
      each(stage, '[data-seed-series]', function (node) { node.textContent = fate.series; });
      each(stage, '[data-seed-fate]', function (node) { node.textContent = fate.text; });
    }
    var big = stage.querySelector('[data-seed-lbig]');
    if (big) {
      big.textContent = letter;
      big.classList.remove('on');
      big.style.removeProperty('--tc');
    }
    var hub = stage.querySelector('[data-wheel-hub]');
    if (hub) {
      hub.textContent = letter;
      hub.setAttribute('font-size', kit.hubSize(letter));
    }
    var kicker = stage.querySelector('[data-wheel-kicker]');
    if (kicker) kicker.textContent = 'Lugar';
  }
  function setInert(on) {
    var page = current();
    each(page, ':scope > header, :scope > main, :scope > footer', function (node) {
      if (on) node.setAttribute('inert', '');
      else node.removeAttribute('inert');
    });
  }
  function paintSound() {
    var button = stageOf() && stageOf().querySelector('[data-seed-sound]');
    if (button) button.setAttribute('aria-pressed', String(!kit.isMuted()));
  }

  function openStage(letter, spinNow) {
    var page = current();
    var stage = stageOf();
    if (!stage || openLetter !== null) return;
    // Only a free letter opens: a filled one is changed with «Quitar».
    if (!page.querySelector('.seat.slot[data-seed-letter="' + letter + '"]')) return;
    lastFocus = document.activeElement;
    openLetter = letter;
    revealed = null;
    setLetter(stage, letter);
    each(page, '.seat.sel', function (seat) { seat.classList.remove('sel'); });
    var seat = page.querySelector('.seat.slot[data-seed-letter="' + letter + '"]');
    if (seat) seat.classList.add('sel');
    var wheelNode = stage.querySelector('[data-wheel]');
    wheelCtl = wheelNode
      ? kit.wheel({
          root: page,
          disc: wheelNode.querySelector('.w-disc'),
          labels: Array.prototype.slice.call(wheelNode.querySelectorAll('[data-wheel-label]')),
          count: Number(wheelNode.getAttribute('data-count')) || 2,
          labelR: Number(wheelNode.getAttribute('data-label-r')) || 172,
          hub: wheelNode.querySelector('[data-wheel-hub]'),
          hubKicker: wheelNode.querySelector('[data-wheel-kicker]'),
          win: wheelNode.querySelector('[data-wheel-win]')
        })
      : null;
    // A fresh start angle per stage, so two spins in a row never look alike.
    if (wheelCtl && !kit.reduce) wheelCtl.place(-Math.random() * 360);
    stage.hidden = false;
    setInert(true);
    paintSound();
    // A flash of the previous request would sit over the stage: the stage tells its own result.
    var toast = page.parentNode && page.parentNode.querySelector(':scope > .flash');
    if (toast) toast.remove();
    var first = stage.querySelector('[data-seed-spin-button]') || stage.querySelector('.solo .btn') || stage.querySelector('[data-seed-close].btn');
    if (spinNow && stage.querySelector('[data-seed-spin]')) spin();
    else if (first) first.focus();
  }

  function closeStage() {
    var stage = stageOf();
    if (!stage || openLetter === null) return;
    // The draw is saved before the wheel moves: Esc during a spin lands it at once instead of hiding the result.
    if (wheelCtl && wheelCtl.spinning()) {
      wheelCtl.finish();
      return;
    }
    var letter = openLetter;
    openLetter = null;
    stage.hidden = true;
    setInert(false);
    each(current(), '.seat.sel', function (seat) { seat.classList.remove('sel'); });
    if (revealed) {
      var done = revealed;
      revealed = null;
      refresh(placedMessage(done), function () {
        markFresh(done.auto ? [done.letter, done.auto.letter] : [done.letter]);
        var target = current().querySelector('.seat[data-seed-letter="' + done.letter + '"] .seed-rm') || current().querySelector('[data-seed-next]');
        if (target) target.focus();
      });
      return;
    }
    var back = current().querySelector('[data-seed-open="' + letter + '"]') || lastFocus;
    if (back && back.focus) back.focus();
  }

  function stageError(message) {
    var box = stageOf() && stageOf().querySelector('[data-seed-error]');
    if (box) {
      box.textContent = message;
      box.hidden = false;
    }
  }

  function spin() {
    var stage = stageOf();
    var form = stage && stage.querySelector('[data-seed-spin]');
    var button = form && form.querySelector('[data-seed-spin-button]');
    if (!form || !wheelCtl || wheelCtl.spinning() || revealed || (button && button.disabled)) return;
    kit.unlockAudio();
    if (button) {
      button.disabled = true;
      button.textContent = 'Girando…';
    }
    var error = stage.querySelector('[data-seed-error]');
    if (error) error.hidden = true;
    each(stage, '[data-seed-hand]', function (hand) { hand.disabled = true; });
    var foot = stage.querySelector('[data-seed-sfn]');
    if (foot) foot.textContent = 'El sorteo ya se hizo en el servidor: Esc muestra el resultado al instante.';
    say('Girando para el lugar ' + openLetter);
    postForm(form)
      .then(function (result) {
        var data = result.data;
        if (!result.ok || !data || data.ok === false) {
          stageError((data && data.error) || 'No se pudo girar la ruleta. Inténtalo de nuevo.');
          if (button) {
            button.disabled = false;
            button.textContent = 'Girar para el lugar ' + openLetter;
          }
          each(stage, '[data-seed-hand]', function (hand) { hand.disabled = false; });
          return;
        }
        var label = stage.querySelector('[data-wheel-label][data-team-slot="' + data.slot + '"]');
        var slice = label ? Number(label.getAttribute('data-wheel-label')) : 1;
        wheelCtl.spinTo(slice, function () { reveal(data, slice); });
      })
      .catch(function () {
        stageError('No hay conexión con el servidor. Inténtalo de nuevo.');
        if (button) {
          button.disabled = false;
          button.textContent = 'Girar para el lugar ' + openLetter;
        }
      });
  }

  function reveal(data, slice) {
    var stage = stageOf();
    revealed = data;
    var color = colorOf(data.slot);
    var wheelNode = stage.querySelector('[data-wheel]');
    if (wheelNode) wheelNode.style.setProperty('--tc', color);
    // As in artboard 04 the hub keeps the letter, in the team's colour; the captain is in the result line below.
    var hub = stage.querySelector('[data-wheel-hub]');
    if (hub) {
      hub.textContent = data.letter;
      hub.setAttribute('font-size', kit.hubSize(data.letter));
    }
    var kicker = stage.querySelector('[data-wheel-kicker]');
    if (kicker) kicker.textContent = 'Salió';
    var path = stage.querySelector('[data-slice="' + slice + '"]');
    var win = stage.querySelector('[data-wheel-win]');
    if (win && path) win.setAttribute('d', path.getAttribute('d'));
    var big = stage.querySelector('[data-seed-lbig]');
    if (big) {
      big.classList.add('on');
      big.style.setProperty('--tc', color);
    }
    var res = stage.querySelector('[data-seed-wres]');
    if (res) {
      res.innerHTML =
        '<div class="big"><span>Salió <span style="color:' + color + '">' + escapeHtml(data.captain) + '</span></span>' +
        '<span class="muted" aria-hidden="true">→</span><span class="sr-only">lugar</span>' +
        '<span class="badge" style="--tc:' + color + '">' + escapeHtml(data.letter) + '</span></div>' +
        '<p>' + escapeHtml(data.fate) +
        (data.auto ? ' · solo quedaba <b>' + escapeHtml(data.auto.captain) + '</b>: entró solo en <b>' + escapeHtml(data.auto.letter) + '</b>' : '') +
        '</p>';
    }
    var actions = stage.querySelector('[data-seed-wact]');
    if (actions) {
      var left = Number(current().getAttribute('data-free')) - 1 - (data.auto ? 1 : 0);
      actions.innerHTML =
        '<button class="btn pri seed-spin" type="button" data-seed-done>Listo · volver a la llave</button>' +
        (data.next && left > 1 ? '<button class="btn" type="button" data-seed-again="' + escapeHtml(data.next) + '">Girar la siguiente letra (' + escapeHtml(data.next) + ')</button>' : '');
    }
    var hand = stage.querySelector('[data-seed-mcp]');
    if (hand) hand.innerHTML = 'El lugar <b>' + escapeHtml(data.letter) + '</b> ya tiene equipo.';
    each(stage, '[data-seed-hand]', function (button) { button.disabled = true; });
    var foot = stage.querySelector('[data-seed-sfn]');
    if (foot) foot.textContent = 'El lugar ya quedó guardado; puedes quitarlo desde la llave.';
    each(stage, '.sf [data-seed-close]', function (link) { link.textContent = 'Cerrar'; });
    kit.confetti(color, wheelNode, { withSound: true });
    kit.chime();
    say('Salió ' + data.captain + ': lugar ' + data.letter + (data.auto ? '. ' + data.auto.captain + ' entró solo en ' + data.auto.letter : ''));
    var done = stage.querySelector('[data-seed-done]');
    if (done) done.focus();
  }

  // ---- Events (delegated: the page content is swapped after every change) -----------------------------------
  document.addEventListener('click', function (event) {
    var target = event.target;
    if (!target.closest || !current()) return;
    var openLink = target.closest('[data-seed-open]');
    if (openLink && openLetter === null) {
      event.preventDefault();
      openStage(openLink.getAttribute('data-seed-open'), false);
      return;
    }
    if (target.closest('[data-seed-close]') || target.closest('.seed-scrim')) {
      event.preventDefault();
      closeStage();
      return;
    }
    if (target.closest('[data-seed-done]')) {
      closeStage();
      return;
    }
    var again = target.closest('[data-seed-again]');
    if (again) {
      var next = again.getAttribute('data-seed-again');
      var data = revealed;
      revealed = null;
      openLetter = null;
      stageOf().hidden = true;
      setInert(false);
      refresh(placedMessage(data), function () {
        markFresh(data.auto ? [data.letter, data.auto.letter] : [data.letter]);
        openStage(next, true);
      });
      return;
    }
    if (target.closest('[data-seed-sound]')) {
      kit.setMuted(!kit.isMuted());
      paintSound();
      return;
    }
    var confirmOpen = target.closest('[data-seed-confirm-open]');
    if (confirmOpen) {
      var dialog = document.getElementById(confirmOpen.getAttribute('data-seed-confirm-open'));
      if (dialog && typeof dialog.showModal === 'function') {
        event.preventDefault();
        dialog.showModal();
      }
      return;
    }
    if (target.closest('[data-seed-confirm-cancel]')) {
      var open = target.closest('dialog');
      if (open) open.close();
    }
  });

  document.addEventListener('submit', function (event) {
    var form = event.target;
    if (!current() || !current().contains(form) || !window.fetch) return;
    if (form.hasAttribute('data-seed-next-form')) {
      var button = form.querySelector('[data-seed-next]');
      var letter = button && button.getAttribute('data-seed-next');
      if (!letter || !stageOf()) return;
      event.preventDefault();
      openStage(letter, true);
      return;
    }
    if (form.hasAttribute('data-seed-spin')) {
      event.preventDefault();
      spin();
      return;
    }
    if (form.hasAttribute('data-seed-assign')) {
      event.preventDefault();
      each(form, 'button', function (button) { button.disabled = true; });
      postForm(form).then(function (result) {
        var data = result.data;
        if (!result.ok || !data || data.ok === false) {
          stageError((data && data.error) || 'No se pudo asignar. Inténtalo de nuevo.');
          each(form, 'button', function (button) { button.disabled = false; });
          return;
        }
        // Assigned by hand: no reveal, the stage closes and the bracket shows the team in place.
        openLetter = null;
        revealed = null;
        if (stageOf()) stageOf().hidden = true;
        setInert(false);
        say(data.captain + ' asignado a mano al lugar ' + data.letter + (data.auto ? '. ' + data.auto.captain + ' entró solo en ' + data.auto.letter : ''));
        refresh(placedMessage(data), function () {
          markFresh(data.auto ? [data.letter, data.auto.letter] : [data.letter]);
          var focus = current().querySelector('.seat[data-seed-letter="' + data.letter + '"] .seed-rm');
          if (focus) focus.focus();
        });
      });
      return;
    }
    if (form.hasAttribute('data-seed-quitar')) {
      event.preventDefault();
      postForm(form).then(function (result) {
        var data = result.data;
        if (!result.ok || !data || data.ok === false) {
          var res = current().querySelector('[data-seed-res]');
          if (res) res.textContent = (data && data.error) || 'No se pudo quitar. Inténtalo de nuevo.';
          else window.location.reload();
          return;
        }
        say(data.message);
        refresh(escapeHtml(data.message), function () {
          var link = current().querySelector('[data-seed-open="' + data.letter + '"]');
          if (link) link.focus();
        });
      });
    }
  });

  document.addEventListener('keydown', function (event) {
    if (openLetter === null) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      closeStage();
      return;
    }
    // Keep the focus inside the stage while it is open.
    if (event.key === 'Tab') {
      var stage = stageOf();
      var focusable = Array.prototype.filter.call(stage.querySelectorAll('button:not([disabled]), a[href]:not([tabindex="-1"])'), function (node) {
        return node.offsetParent !== null;
      });
      if (focusable.length === 0) return;
      var first = focusable[0];
      var last = focusable[focusable.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  });

  window.addEventListener('resize', fit);
  fit();
  // `?lugar=X` (no-JS path) rendered the stage open: wire it as an open stage.
  var initial = stageOf();
  if (initial && !initial.hidden) {
    var letter = initial.getAttribute('data-letter');
    initial.hidden = true;
    openStage(letter, false);
  }
})();

// Searchable dropdown, portal edition: the panel lives in <body> with fixed coordinates, so no card
// clips it and the page never reflows. Without JavaScript the native select stays visible. Options may
// carry data-label (shorter text), data-hint (a medal pill) and data-meta (a right-aligned value); disabled
// options are left out. window.draftCombo.upgrade() upgrades selects added later (the previa autosave).
(function () {
  var normalize = function (text) {
    return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  };

  var portal = document.createElement('div');
  portal.className = 'combo-portal';
  portal.hidden = true;
  var search = document.createElement('input');
  search.type = 'search';
  search.className = 'combo-search';
  search.placeholder = 'Buscar…';
  search.setAttribute('aria-label', 'Buscar en la lista');
  var list = document.createElement('div');
  list.className = 'combo-list';
  list.setAttribute('role', 'listbox');
  portal.append(search, list);
  var attached = false;

  var current = null; // { select, trigger }

  var optionsOf = function (select) {
    return Array.prototype.slice
      .call(select.options)
      .filter(function (option) { return !option.disabled || option.selected; })
      .map(function (option) {
        return {
          value: option.value,
          label: option.getAttribute('data-label') || option.textContent,
          search: option.textContent,
          hint: option.getAttribute('data-hint') || '',
          tier: option.getAttribute('data-tier') || '',
          meta: option.getAttribute('data-meta') || ''
        };
      });
  };
  var hintPill = function (option) {
    var pill = document.createElement('span');
    pill.className = 'combo-hint' + (option.tier ? ' ' + option.tier : '');
    pill.textContent = option.hint;
    return pill;
  };
  var render = function (query) {
    var needle = normalize(query);
    list.textContent = '';
    // Rendered top-down; orient() flips the order only when the panel opens above the field.
    list.setAttribute('data-up', '0');
    var items = optionsOf(current.select).filter(function (option) {
      return needle === '' || normalize(option.search).indexOf(needle) !== -1;
    });
    if (items.length === 0) {
      var empty = document.createElement('div');
      empty.className = 'combo-empty';
      empty.textContent = 'Sin resultados';
      list.appendChild(empty);
      return;
    }
    items.forEach(function (option, index) {
      var item = document.createElement('button');
      item.type = 'button';
      item.className = 'combo-option' + (index === 0 ? ' active' : '');
      item.dataset.value = option.value;
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(option.value === current.select.value));
      var text = document.createElement('span');
      text.textContent = option.label;
      item.appendChild(text);
      if (option.hint) item.appendChild(hintPill(option));
      if (option.meta) {
        var meta = document.createElement('span');
        meta.className = 'combo-meta';
        meta.textContent = option.meta;
        item.appendChild(meta);
      }
      item.addEventListener('click', function () {
        choose(option.value);
      });
      list.appendChild(item);
    });
  };
  // When the panel flips above, the list starts next to the field (first option closest to it).
  var orient = function () {
    var up = portal.classList.contains('up') ? '1' : '0';
    if (list.getAttribute('data-up') === up) return;
    list.setAttribute('data-up', up);
    Array.prototype.slice.call(list.children).reverse().forEach(function (item) {
      list.appendChild(item);
    });
  };
  var close = function () {
    if (!current) return;
    current.trigger.setAttribute('aria-expanded', 'false');
    portal.hidden = true;
    current = null;
  };
  var choose = function (value) {
    if (!current) return;
    var select = current.select;
    var trigger = current.trigger;
    select.value = value;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    close();
    trigger.focus();
  };
  var place = function (trigger, side) {
    var rect = trigger.getBoundingClientRect();
    var width = Math.max(rect.width, 280);
    var margin = 8;
    portal.style.width = Math.min(width, window.innerWidth - margin * 2) + 'px';
    portal.hidden = false;
    var height = portal.offsetHeight;
    var left;
    var top;
    if (side) {
      // Beside the field: the next team stays visible and clickable.
      left = rect.left - portal.offsetWidth - margin;
      top = rect.top;
      if (left < margin) {
        left = Math.min(rect.left, window.innerWidth - portal.offsetWidth - margin);
        top = rect.bottom + 4;
      }
    } else {
      left = rect.left;
      top = rect.bottom + 4;
      if (top + height > window.innerHeight - margin) top = rect.top - height - 4;
    }
    top = Math.max(margin, Math.min(top, window.innerHeight - height - margin));
    left = Math.max(margin, Math.min(left, window.innerWidth - portal.offsetWidth - margin));
    portal.classList.toggle('up', side ? false : top < rect.top);
    portal.style.left = left + 'px';
    portal.style.top = top + 'px';
  };
  var open = function (select, trigger) {
    close();
    current = { select: select, trigger: trigger };
    trigger.setAttribute('aria-expanded', 'true');
    search.value = '';
    render('');
    place(trigger, select.hasAttribute('data-combobox-side'));
    orient();
    search.focus();
  };

  var SEARCH_ICON = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="7" cy="7" r="4.6" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="m10.5 10.5 3 3" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
  var upgradeOne = function (select) {
    if (select.classList.contains('combo-native')) return;
    if (!attached) {
      document.body.appendChild(portal);
      attached = true;
    }
    var wrapper = document.createElement('div');
    wrapper.className = 'combo';
    select.parentNode.insertBefore(wrapper, select);
    wrapper.appendChild(select);
    select.classList.add('combo-native');
    var trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'combo-trigger';
    trigger.setAttribute('aria-haspopup', 'listbox');
    trigger.setAttribute('aria-expanded', 'false');
    if (select.getAttribute('aria-label')) trigger.setAttribute('aria-label', select.getAttribute('aria-label'));
    var label = document.createElement('span');
    label.className = 'combo-label';
    var hint = document.createElement('span');
    var fill = document.createElement('span');
    fill.className = 'combo-fill';
    var caret = document.createElement('span');
    caret.className = 'combo-caret';
    if (select.getAttribute('data-combobox-icon') === 'search') caret.innerHTML = SEARCH_ICON;
    else caret.textContent = '▾';
    trigger.append(label, hint, fill, caret);
    wrapper.appendChild(trigger);
    var sync = function () {
      var option = select.options[select.selectedIndex];
      label.textContent = !select.value && select.getAttribute('data-placeholder') ? select.getAttribute('data-placeholder') : option ? option.getAttribute('data-label') || option.textContent : '';
      var text = option && option.value ? option.getAttribute('data-hint') : '';
      hint.className = text ? 'combo-hint' + (option.getAttribute('data-tier') ? ' ' + option.getAttribute('data-tier') : '') : '';
      hint.textContent = text || '';
      hint.hidden = !text;
      trigger.classList.toggle('empty', !select.value);
    };
    trigger.addEventListener('click', function (event) {
      event.stopPropagation();
      if (current && current.trigger === trigger) close();
      else open(select, trigger);
    });
    select.addEventListener('change', sync);
    sync();
  };
  var upgrade = function (root) {
    Array.prototype.forEach.call((root || document).querySelectorAll('select[data-combobox]'), upgradeOne);
  };
  window.draftCombo = { upgrade: upgrade, close: close };
  upgrade(document);

  search.addEventListener('input', function () {
    render(search.value);
    // Filtering changes the height: re-anchor so a flipped panel stays glued to its field.
    if (current) {
      place(current.trigger, current.select.hasAttribute('data-combobox-side'));
      orient();
    }
  });
  search.addEventListener('keydown', function (event) {
    var all = Array.prototype.slice.call(list.querySelectorAll('.combo-option'));
    var active = list.querySelector('.combo-option.active');
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (all.length === 0) return;
      var index = active ? all.indexOf(active) : -1;
      index = event.key === 'ArrowDown' ? Math.min(all.length - 1, index + 1) : Math.max(0, index - 1);
      all.forEach(function (item) { item.classList.remove('active'); });
      all[index].classList.add('active');
      all[index].scrollIntoView({ block: 'nearest' });
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (active) choose(active.dataset.value);
    } else if (event.key === 'Escape') {
      event.preventDefault();
      var trigger = current && current.trigger;
      close();
      if (trigger) trigger.focus();
    }
  });
  document.addEventListener('pointerdown', function (event) {
    if (!current) return;
    if (portal.contains(event.target) || current.trigger.contains(event.target)) return;
    close();
    // The click that follows this pointerdown lands on the other trigger and opens it.
  });
  // Scrolling inside the list must not close it; only a page scroll does.
  window.addEventListener('scroll', function (event) {
    if (!current) return;
    if (portal.contains(event.target) || current.trigger.contains(event.target)) return;
    close();
  }, true);
  window.addEventListener('resize', close);
})();
