// The roles: no more than the group says (`data-max-checked`). Players and admins share it; the server checks again.
(() => {
  'use strict';
  const boxesOf = (group) => [...group.querySelectorAll('input[type="checkbox"]')];
  // Below the limit, or taking back one of those that were saved before there was a limit.
  const allowed = (group, box) => {
    const others = boxesOf(group).filter((other) => other.checked && other !== box);
    return others.length < Number(group.dataset.maxChecked) || (box.defaultChecked && others.every((other) => other.defaultChecked));
  };
  // Never `disabled`: on Back the browser does not return the mark of a disabled box, and disabling one takes the focus away.
  const paint = (group) => boxesOf(group).forEach((box) => box.setAttribute('aria-disabled', String(!box.checked && !allowed(group, box))));
  const paintAll = () => document.querySelectorAll('[data-max-checked]').forEach(paint);

  document.addEventListener('click', (event) => {
    const group = event.target.closest('[data-max-checked]');
    // The browser marks the box before telling: refusing the click takes the mark off again.
    if (group && event.target.checked && !allowed(group, event.target)) event.preventDefault();
  });
  document.addEventListener('change', (event) => {
    const group = event.target.closest('[data-max-checked]');
    if (group) paint(group);
  });
  paintAll();
  // Back from another page: the browser has just returned what was marked.
  addEventListener('pageshow', paintAll);

  // The answer of the server to an organizer opens at the top: the first message of that form goes to the middle of the screen.
  document.querySelectorAll('[data-max-checked]').forEach((group) => {
    group.closest('form')?.querySelector('.err-text[role="alert"]')?.scrollIntoView({ block: 'center' });
  });

  // Told before sending where the answer of the server would lose the screenshot or leave the message out of sight.
  document.querySelectorAll('form[data-roles-first]').forEach((form) => {
    form.addEventListener('submit', (event) => {
      const group = form.querySelector('[data-max-checked]');
      const marked = boxesOf(group).filter((box) => box.checked);
      const problem = marked.length === 0 ? group.dataset.none : marked.length > Number(group.dataset.maxChecked) ? group.dataset.tooMany : '';
      if (!problem) return;
      event.preventDefault();
      group.classList.add('bad');
      group.querySelector('.err')?.remove();
      const message = document.createElement('span');
      Object.assign(message, { className: 'err', id: 'roles-error', textContent: problem });
      message.setAttribute('role', 'alert');
      group.querySelector('div').after(message);
      group.setAttribute('aria-describedby', 'roles-help roles-error');
      (marked[0] ?? boxesOf(group)[0]).focus();
      group.scrollIntoView({ block: 'center' });
    });
  });
})();
