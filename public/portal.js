// Player area. Every form works without this file; it only saves a mistake or a trip to the server.
(() => {
  'use strict';
  const $ = (id) => document.getElementById(id);

  // One password field that can be read, instead of typing it twice.
  document.querySelectorAll('[data-show]').forEach((button) => { button.hidden = false; });
  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-show]');
    if (!button) return;
    const input = $(button.dataset.show);
    const reveal = input.type === 'password';
    input.type = reveal ? 'text' : 'password';
    button.textContent = reveal ? 'Ocultar' : 'Mostrar';
    button.setAttribute('aria-pressed', String(reveal));
  });
  // Password managers and browsers only recognize a password field.
  document.addEventListener('submit', (event) => {
    event.target.querySelectorAll('.pass-line input').forEach((input) => { input.type = 'password'; });
    // A second click must not send the form twice.
    if (event.defaultPrevented) return;
    setTimeout(() => event.target.querySelectorAll('button[type="submit"]').forEach((button) => { button.disabled = true; }), 0);
  });
  // Back from the next page: the browser restores this one as it was left.
  addEventListener('pageshow', (event) => {
    if (event.persisted) document.querySelectorAll('form button[type="submit"]').forEach((button) => { button.disabled = false; });
  });

  // A corrected field stops looking wrong at once.
  document.addEventListener('input', (event) => {
    const field = event.target.closest('.pt-field.bad');
    if (!field) return;
    field.classList.remove('bad');
    field.querySelectorAll('.err').forEach((message) => message.remove());
    event.target.removeAttribute('aria-invalid');
  });

  // The medal is a quick way to notice a mistyped MMR.
  const mmr = $('mmr');
  const medalBox = $('mmr-medal');
  if (mmr && medalBox) {
    const cuts = JSON.parse(medalBox.dataset.cuts);
    const show = () => {
      const typed = mmr.value.replace(/\D/g, '');
      const cut = typed === '' || Number(typed) > Number(medalBox.dataset.max) ? undefined : cuts.filter((item) => item.from <= Number(typed)).at(-1);
      medalBox.hidden = !cut;
      medalBox.replaceChildren();
      if (!cut) return;
      const picture = document.createElement('img');
      Object.assign(picture, { src: `/assets/ranks/rank-${cut.tier}.png`, alt: '', width: 34, height: 34 });
      medalBox.append(picture, cut.label);
    };
    mmr.addEventListener('input', show);
    show();
  }

  // «Dota dice…»: the nickname behind the number, so the player sees at once whether it is theirs.
  const dota = $('dota');
  const says = $('dota-is');
  if (dota && says) {
    const nickField = $('nick-field');
    const write = (off, title, name, detail) => {
      const line = document.createElement('span');
      line.append(title);
      if (name) { const strong = document.createElement('b'); strong.textContent = name; line.append(' ', strong); }
      const small = document.createElement('small');
      small.textContent = detail;
      says.replaceChildren(line, small);
      says.classList.toggle('off', off);
      says.hidden = false;
    };
    let timer; let asked = '';
    const ask = async () => {
      const id = dota.value.trim();
      asked = id;
      if (!/^\d{4,10}$/.test(id)) { says.hidden = true; return; }
      try {
        const answer = await (await fetch(`/cuenta/dota/${id}`, { headers: { Accept: 'application/json' } })).json();
        if (asked !== id) return;
        if (answer.nick) write(false, 'Dota dice:', answer.nick, says.dataset.found);
        else if (answer.reason === 'missing') write(true, 'Dota no encuentra ese ID.', '', nickField ? 'Revisa el número. Si está bien, escribe tu apodo y sigue.' : 'Revisa el número. Si está bien, puedes seguir.');
        else write(true, 'Dota no responde ahora.', '', nickField ? 'Escribe tu apodo y sigue. El organizador revisará tu ID después.' : 'Puedes seguir. El organizador revisará tu ID después.');
        if (nickField) nickField.hidden = Boolean(answer.nick);
      } catch {
        if (asked === id) says.hidden = true;
      }
    };
    dota.addEventListener('input', () => { asked = ''; says.hidden = true; clearTimeout(timer); timer = setTimeout(ask, 600); });
    if (dota.value && !dota.closest('.bad') && says.hidden) ask();
  }

  // Countdown of «Enviar otro código».
  const resend = document.querySelector('[data-wait]');
  if (resend) {
    const status = $('resend-status');
    const until = Date.now() + Number(resend.dataset.wait) * 1000;
    const tick = () => {
      const left = Math.ceil((until - Date.now()) / 1000);
      resend.disabled = left > 0;
      status.textContent = left > 0 ? `Podrás pedirlo en ${left} ${left === 1 ? 'segundo' : 'segundos'}.` : '';
      if (left > 0) setTimeout(tick, 1000);
    };
    if (Number(resend.dataset.wait) > 0) tick();
  }
})();
