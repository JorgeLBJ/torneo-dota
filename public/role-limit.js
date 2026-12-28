// A group of checkboxes with a limit (`data-max-checked`): once it is reached the rest cannot be marked. Players and
// admins share it; the server refuses more than the limit anyway.
(() => {
  'use strict';
  const limit = (group) => {
    const boxes = [...group.querySelectorAll('input[type="checkbox"]')];
    const full = boxes.filter((box) => box.checked).length >= Number(group.dataset.maxChecked);
    boxes.forEach((box) => { box.disabled = full && !box.checked; });
  };
  const all = () => document.querySelectorAll('[data-max-checked]').forEach(limit);
  document.addEventListener('change', (event) => {
    const group = event.target.closest('[data-max-checked]');
    if (group) limit(group);
  });
  all();
  // Back from another page: the browser restores what was marked.
  addEventListener('pageshow', all);
})();
