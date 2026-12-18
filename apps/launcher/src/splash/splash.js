// Start-up checklist: each row turns into a tick (or a note) as the main process reports it.
(function startSplash() {
  'use strict';

  window.optishadeSplash?.onStep(({ id, state, detail }) => {
    const row = document.querySelector(`[data-step="${CSS.escape(String(id))}"]`);
    if (!row) return;
    row.className = state;
    row.querySelector('b').textContent = String(detail || '');
  });
})();
