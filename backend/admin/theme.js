/* Applies the saved light/dark choice before the page draws, so it never flashes the wrong colours. */
'use strict';
function applyTheme(mode) {
  if (mode === 'light' || mode === 'dark') document.documentElement.dataset.theme = mode;
  else delete document.documentElement.dataset.theme; // "system": follow the computer's setting
}
applyTheme(localStorage.getItem('garuka.admin.theme'));
