import { applyTheme, fitView, loadLocal, pushHistory } from './core/history.js';
import { recalcAndRender } from './core/model.js';
import { makePreset } from './presets.js';
import { state } from './state.js';
import { bindEvents } from './ui/events.js';

// ==================== ЗАПУСК ПРИЛОЖЕНИЯ ====================
function init() {
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  state.theme = prefersDark ? 'dark' : 'light';
  const loaded = loadLocal();
  applyTheme();
  if (!loaded || state.points.length === 0) {
    const def = makePreset('bay');
    state.points = def.points;
    state.edges = def.edges;
  }
  bindEvents();
  fitView();
  pushHistory();
  recalcAndRender();
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', () => {
    try { init(); } catch (err) { console.error(err); }
  });
} else {
  try { init(); } catch (err) { console.error(err); }
}
