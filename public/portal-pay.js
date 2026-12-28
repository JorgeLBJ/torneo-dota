// Paying: copy the account numbers and preview the screenshot. The page works without this file.
(() => {
  'use strict';
  const MAX_BYTES = 8 * 1024 * 1024;
  const TYPES = ['image/jpeg', 'image/png', 'image/webp'];

  // ---------- Copy buttons ----------
  const copyByHand = (text) => {
    const area = document.createElement('textarea');
    area.value = text;
    document.body.append(area);
    area.select();
    document.execCommand('copy');
    area.remove();
  };
  document.querySelectorAll('[data-copy]').forEach((button) => {
    button.hidden = false;
    button.addEventListener('click', () => {
      const text = button.dataset.copy;
      if (navigator.clipboard) navigator.clipboard.writeText(text).catch(() => copyByHand(text));
      else copyByHand(text);
      const label = button.querySelector('em');
      label.textContent = 'Copiado';
      setTimeout(() => { label.textContent = 'Copiar'; }, 1600);
    });
  });

  // ---------- The roles ----------
  // Told before sending: a page that comes back from the server has lost the screenshot.
  const picks = document.querySelector('.pay-steps .role-picks');
  picks?.closest('form').addEventListener('submit', (event) => {
    const marked = picks.querySelectorAll(':checked').length;
    const most = Number(picks.dataset.maxChecked);
    // More than the limit: they were marked before there was one.
    if (marked > 0 && marked <= most) return;
    event.preventDefault();
    picks.classList.add('bad');
    picks.querySelector('.err')?.remove();
    const message = document.createElement('span');
    Object.assign(message, { className: 'err', id: 'roles-error', textContent: marked === 0 ? 'Marca al menos un rol.' : `Marca ${most} roles como máximo.` });
    message.setAttribute('role', 'alert');
    picks.querySelector('div').after(message);
    picks.querySelector('input').focus();
    picks.scrollIntoView({ block: 'center' });
  });

  // ---------- The screenshot ----------
  const box = document.querySelector('[data-proof]');
  if (!box) return;
  const form = box.closest('form');
  const input = box.querySelector('input[type="file"]');
  const drop = box.querySelector('.pt-drop');
  const preview = box.querySelector('.pay-file');
  const wrong = box.querySelector('[data-proof-wrong]');
  const send = form.querySelector('button[type="submit"]');
  const why = form.querySelector('#why');
  drop.classList.add('ready');

  const problem = (file) => {
    if (file.size === 0) return 'El archivo está vacío. Elige otra captura.';
    if (!TYPES.includes(file.type)) return 'Sube una imagen JPG, PNG o WebP de hasta 8 MB, por ejemplo una captura de pantalla del comprobante.';
    return file.size > MAX_BYTES ? 'Pesa más de 8 MB. Sube una imagen JPG, PNG o WebP de hasta 8 MB.' : '';
  };
  const size = (bytes) => (bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`);

  const show = () => {
    const file = input.files[0];
    const message = file ? problem(file) : '';
    wrong.hidden = !message;
    if (message) {
      wrong.querySelector('b').textContent = `${file.name} no se puede adjuntar`;
      wrong.querySelector('span').textContent = message;
      input.value = '';
    }
    const attached = Boolean(file) && !message;
    drop.classList.toggle('bad', Boolean(message));
    drop.querySelector('b').textContent = message ? 'Elegir otro archivo' : 'Elige la captura o arrástrala aquí';
    drop.hidden = attached;
    preview.hidden = !attached;
    send.disabled = !attached;
    why.hidden = attached;
    const image = preview.querySelector('img');
    URL.revokeObjectURL(image.src);
    if (!attached) return;
    image.src = URL.createObjectURL(file);
    preview.querySelector('b').textContent = file.name;
    preview.querySelector('small').textContent = size(file.size);
  };

  input.addEventListener('change', () => {
    // What the server said about the previous attempt no longer applies.
    box.querySelector('#proof-error')?.remove();
    input.removeAttribute('aria-invalid');
    show();
  });
  drop.addEventListener('dragover', (event) => event.preventDefault());
  drop.addEventListener('drop', (event) => {
    event.preventDefault();
    const [first] = event.dataTransfer.files;
    if (!first) return;
    // Only one is sent: the one shown.
    const one = new DataTransfer();
    one.items.add(first);
    input.files = one.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  preview.querySelector('[data-change]').addEventListener('click', () => input.click());
  preview.querySelector('[data-remove]').addEventListener('click', () => {
    input.value = '';
    show();
    input.focus();
  });
  show();
})();
