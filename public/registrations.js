// Tournaments list, registrations of the configuration and Inscritos. Every form works without this file.
(function () {
  function each(selector, run) {
    Array.prototype.forEach.call(document.querySelectorAll(selector), run);
  }

  // Copies a link. The trigger may be a button (hidden until there is JavaScript) or a link to the page itself.
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    var area = document.createElement('textarea');
    area.value = text;
    document.body.appendChild(area);
    area.select();
    var copied = document.execCommand('copy');
    area.remove();
    return copied ? Promise.resolve() : Promise.reject(new Error('copy'));
  }
  each('[data-copy]', function (trigger) {
    var label = trigger.querySelector('span');
    var before = label.textContent;
    trigger.hidden = false;
    trigger.addEventListener('click', function (event) {
      event.preventDefault();
      copyText(trigger.getAttribute('data-copy')).then(
        function () {
          label.textContent = 'Enlace copiado';
          setTimeout(function () { label.textContent = before; }, 2000);
        },
        function () { window.prompt('Copia el enlace', trigger.getAttribute('data-copy')); },
      );
    });
  });

  each('[data-switch]', function (input) {
    var label = document.getElementById(input.getAttribute('data-switch'));
    input.addEventListener('change', function () {
      label.textContent = label.getAttribute(input.checked ? 'data-on' : 'data-off');
    });
  });

  // What each method charges follows the two price fields; with both at 0 there is nothing to charge.
  var fees = document.querySelectorAll('[data-fee]');
  function cents(currency) {
    var field = document.querySelector('[data-fee="' + currency + '"]');
    return Math.round(Number(field.value.replace(',', '.')) * 100) || 0;
  }
  function charge(changed) {
    var free = cents('PEN') === 0 && cents('EUR') === 0;
    each('[data-charge]', function (line) {
      var currency = line.getAttribute('data-charge');
      var amount = (cents(currency) / 100).toFixed(2);
      line.textContent = cents(currency) > 0
        ? 'Cobra ' + (currency === 'EUR' ? amount + ' €' : 'S/ ' + amount)
        : line.getAttribute('data-no-price');
    });
    each('[data-paid-only]', function (part) { part.hidden = free; });
    if (changed) each('[data-free-only]', function (part) { part.hidden = !free; });
  }
  if (fees.length) {
    Array.prototype.forEach.call(fees, function (field) {
      field.addEventListener('input', function () { charge(true); });
    });
    charge(false);
  }

  var form = document.querySelector('[data-create]');
  if (!form) return;
  var teams = form.querySelector('[data-teams]');
  teams.addEventListener('input', function () {
    var places = Math.max(0, Number(teams.value) || 0) * 5;
    if (!places) return;
    form.querySelector('[data-seats]').value = places;
    form.querySelector('[data-seats-hint]').textContent = 'Sugeridos: ' + places + '.';
  });
  // The confirmation dialog only opens for a form the browser accepts; otherwise the submit shows what is wrong.
  form.addEventListener('click', function (event) {
    if (!event.target.closest('[data-confirm-open]')) return;
    if (!form.checkValidity()) {
      event.stopPropagation();
      return;
    }
    var open = form.elements.open.checked;
    form.querySelector('[data-created-note]').textContent = !open
      ? 'Las inscripciones quedan cerradas: las abres cuando quieras en Configuración.'
      : form.elements.closes.value
        ? 'Las inscripciones quedan abiertas hasta la fecha de cierre que pusiste.'
        : 'Las inscripciones quedan abiertas hasta que las cierres.';
  }, true);
  var newLink = document.querySelector('[data-new-tournament]');
  newLink.addEventListener('click', function () {
    setTimeout(function () { form.elements.name.focus(); }, 0);
  });
})();
