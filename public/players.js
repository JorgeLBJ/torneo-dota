// Progressive enhancements of the «Jugadores» screens; every one works without them.
(function () {
  // A dialog the server sent open becomes a real modal, and «Cerrar» closes it without reloading.
  document.querySelectorAll('dialog[data-open-modal]').forEach(function (dialog) {
    if (typeof dialog.showModal !== 'function') return;
    dialog.close();
    dialog.showModal();
  });
  document.querySelectorAll('dialog a[data-confirm-cancel]').forEach(function (link) {
    link.addEventListener('click', function (event) {
      event.preventDefault();
      link.closest('dialog').close();
    });
  });

  document.querySelectorAll('[data-copy]').forEach(function (button) {
    button.addEventListener('click', function () {
      var source = document.getElementById(button.getAttribute('data-copy'));
      if (!source || !navigator.clipboard) return;
      var text = source.value !== undefined ? source.value : source.textContent;
      navigator.clipboard.writeText(text.trim()).then(function () {
        button.textContent = button.getAttribute('data-copied');
      });
    });
  });

  // «Así quedará» follows the choices.
  document.querySelectorAll('form.merge input[type="radio"]').forEach(function (radio) {
    radio.addEventListener('change', function () {
      document.querySelectorAll('[data-of="' + radio.name + '"]').forEach(function (value) {
        value.hidden = value.getAttribute('data-side') !== radio.value;
      });
    });
  });
})();
