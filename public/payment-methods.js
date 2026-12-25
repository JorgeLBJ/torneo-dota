// Medios de pago: the switch saves by itself and the QR has its own buttons and preview. The page works without it.
(function () {
  'use strict';
  document.querySelectorAll('[data-visible]').forEach(function (box) {
    box.addEventListener('change', function () {
      box.form.submit();
    });
  });

  // «?ver=historial» is a link to the history even without its #anchor.
  var history = document.getElementById('historial');
  if (history && !location.hash && /[?&]ver=historial/.test(location.search)) history.scrollIntoView();

  var field = document.querySelector('[data-qr]');
  if (!field) return;
  var find = function (name) {
    return field.querySelector('[data-qr-' + name + ']');
  };
  var img = find('img');
  var name = find('name');
  var pick = find('pick');
  var clear = find('clear');
  var file = find('file');
  var remove = find('remove');
  var error = find('error');
  var hint = find('hint');
  var stored = { src: img.getAttribute('src'), name: name.textContent, hint: hint.textContent };
  // The same limits the server checks again.
  var MAX_BYTES = 8 * 1024 * 1024;

  function show(src, label, pending) {
    img.hidden = !src;
    if (src) img.src = src;
    name.textContent = label;
    pick.textContent = src ? 'Cambiar QR' : 'Subir QR';
    clear.hidden = !src;
    hint.textContent = pending ? 'Falta guardar: pulsa «Guardar Yape».' : stored.hint;
  }

  field.classList.add('js');
  pick.hidden = false;
  clear.hidden = !stored.src;
  pick.addEventListener('click', function () {
    file.click();
  });
  clear.addEventListener('click', function () {
    // Removing a picture that was never saved leaves nothing to save.
    file.value = '';
    if (remove) remove.checked = !!stored.src;
    error.hidden = true;
    show('', '', !!stored.src);
    pick.focus();
  });
  file.addEventListener('change', function () {
    var chosen = file.files[0];
    if (!chosen) return show(stored.src, stored.name, false);
    var ok = /^image\/(png|jpeg|webp)$/.test(chosen.type) && chosen.size <= MAX_BYTES;
    error.textContent = 'Ese archivo no sirve. Sube una imagen JPG, PNG o WebP de hasta 8 MB.';
    error.hidden = ok;
    if (!ok) {
      file.value = '';
      return;
    }
    if (remove) remove.checked = false;
    show(URL.createObjectURL(chosen), chosen.name, true);
  });
})();
