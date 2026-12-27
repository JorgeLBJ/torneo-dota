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
})();
