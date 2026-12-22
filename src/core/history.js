import { STORAGE_KEY } from '../constants.js';
import { recalcAndRender } from './model.js';
import { el } from '../dom.js';
import { history, state } from '../state.js';
import { closeBasePopover, closeWallPopover } from '../ui/popovers.js';
import { getSvgSize } from '../utils/format.js';

// ==================== ИСТОРИЯ И LOCALSTORAGE ====================
// Сбрасывает дополнительные замеры (manualBases и customMeasures) после изменения геометрии,
// чтобы устаревшие замеры не искажали расчёт площади.
export function clearExtraMeasuresOnGeometryChange() {
  const hadMB = Object.keys(state.manualBases || {}).length > 0;
  const hadCM = Array.isArray(state.customMeasures) && state.customMeasures.length > 0;
  if (!hadMB && !hadCM) return false;
  state.manualBases = {};
  state.customMeasures = [];
  state.measureStart = null;
  state.measureHover = null;
  closeBasePopover();
  return true;
}

export function snapshotState() {
  return JSON.stringify({
    points: state.points.map(p => ({ x: p.x, y: p.y })),
    edges: state.edges.map(e => [e[0], e[1]]),
    lockedEdges: Array.from(state.lockedEdges),
    lockedAngles: Array.from(state.lockedAngles),
    lockedVertices: Array.from(state.lockedVertices),
    fictEnabled: state.fictEnabled,
    fictEdges: state.fictEdges,
    manualBases: state.manualBases,
    customMeasures: state.customMeasures,
    loopDecompModes: state.loopDecompModes,
    loopHoleOverrides: state.loopHoleOverrides,
    decompMode: state.decompMode,
    closureMeta: state.closureMeta,
  });
}
export function pushHistory() {
  const snap = snapshotState();
  if (history.idx >= 0 && history.stack[history.idx] === snap) {
    saveLocal();
    return;
  }
  history.stack = history.stack.slice(0, history.idx + 1);
  history.stack.push(snap);
  if (history.stack.length > history.max) history.stack.shift();
  history.idx = history.stack.length - 1;
  syncHistoryButtons();
  saveLocal();
}
export function restoreHistory(snapStr) {
  try {
    const s = JSON.parse(snapStr);
    state.points = (s.points || []).map(p => ({ x: +p.x, y: +p.y }));
    state.edges = (s.edges || []).filter(([u, v]) => state.points[u] && state.points[v] && u !== v);
    state.lockedEdges = new Set(s.lockedEdges || []);
    state.lockedAngles = new Set(s.lockedAngles || []);
    state.lockedVertices = new Set((s.lockedVertices || []).filter(i => state.points[i]));
    state.fictEnabled = s.fictEnabled !== false;
    state.fictEdges = s.fictEdges || {};
    state.manualBases = s.manualBases || {};
    state.customMeasures = Array.isArray(s.customMeasures) ? s.customMeasures : [];
    state.loopDecompModes = s.loopDecompModes || {};
    state.loopHoleOverrides = s.loopHoleOverrides || {};
    state.decompMode = s.decompMode || 'auto';
    state.closureMeta = s.closureMeta || null;
    state.selectedVertices.clear();
    state.selectedEdges.clear();
    state.activeVertexIdx = -1;
    state.connectStartIdx = -1;
    state.measureStart = null;
    state.measureHover = null;
    state.wallEditIdx = -1;
    state.wallEditPreview = null;
    state.baseEditInfo = null;
    state.transformOp = null;
    closeWallPopover();
    closeBasePopover();
    syncHistoryButtons();
    recalcAndRender();
    saveLocal();
  } catch (err) {
    console.error('Ошибка восстановления истории:', err);
  }
}
export function syncHistoryButtons() {
  el.btnUndo.disabled = history.idx <= 0;
  el.btnRedo.disabled = history.idx >= history.stack.length - 1;
}
export function saveLocal() {
  try {
    const payload = {
      points: state.points,
      edges: state.edges,
      lockedEdges: Array.from(state.lockedEdges),
      lockedAngles: Array.from(state.lockedAngles),
      lockedVertices: Array.from(state.lockedVertices),
      fictEnabled: state.fictEnabled,
      fictEdges: state.fictEdges,
      manualBases: state.manualBases,
      customMeasures: state.customMeasures,
      loopDecompModes: state.loopDecompModes,
      loopHoleOverrides: state.loopHoleOverrides,
      decompMode: state.decompMode,
      unit: state.unit,
      gridStep: state.gridStep,
      angleStep: state.angleStep,
      snapGrid: state.snapGrid,
      snapOrtho: state.snapOrtho,
      snapTrack: state.snapTrack,
      showAngles: state.showAngles,
      showLabels: state.showLabels,
      theme: state.theme,
      wastePct: state.wastePct,
      closureMeta: state.closureMeta,
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
  } catch { /* ignore quota */ }
}
export function loadLocal() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return false;
    const s = JSON.parse(raw);
    if (!Array.isArray(s.points) || !Array.isArray(s.edges)) return false;
    state.points = s.points.map(p => ({ x: Number(p.x) || 0, y: Number(p.y) || 0 }));
    state.edges = s.edges.filter(([u, v]) => Number.isInteger(u) && Number.isInteger(v) && state.points[u] && state.points[v] && u !== v);
    state.lockedEdges = new Set(Array.isArray(s.lockedEdges) ? s.lockedEdges : []);
    state.lockedAngles = new Set(Array.isArray(s.lockedAngles) ? s.lockedAngles : []);
    state.lockedVertices = new Set(Array.isArray(s.lockedVertices) ? s.lockedVertices.filter(i => Number.isInteger(i) && state.points[i]) : []);
    state.fictEnabled = s.fictEnabled !== false;
    state.fictEdges = (s.fictEdges && typeof s.fictEdges === 'object') ? s.fictEdges : {};
    state.manualBases = (s.manualBases && typeof s.manualBases === 'object') ? s.manualBases : {};
    state.customMeasures = Array.isArray(s.customMeasures) ? s.customMeasures : [];
    state.loopDecompModes = (s.loopDecompModes && typeof s.loopDecompModes === 'object') ? s.loopDecompModes : {};
    state.loopHoleOverrides = (s.loopHoleOverrides && typeof s.loopHoleOverrides === 'object') ? s.loopHoleOverrides : {};
    state.decompMode = ['auto', 'triangles', 'trapezoids'].includes(s.decompMode) ? s.decompMode : 'auto';
    state.unit = ['m', 'cm', 'mm'].includes(s.unit) ? s.unit : 'm';
    state.gridStep = [0.001, 0.005, 0.01, 0.05, 0.1, 0.25, 0.5, 1].includes(Number(s.gridStep)) ? Number(s.gridStep) : 0.1;
    state.angleStep = [1, 0.5, 0.1, 0.01, 0.001].includes(Number(s.angleStep)) ? Number(s.angleStep) : 1;
    state.snapGrid = s.snapGrid !== false;
    state.snapOrtho = s.snapOrtho !== false;
    state.snapTrack = s.snapTrack !== false;
    state.showAngles = s.showAngles !== false;
    state.showLabels = s.showLabels !== false;
    state.theme = s.theme === 'light' ? 'light' : 'dark';
    state.wastePct = [0, 5, 10, 15].includes(Number(s.wastePct)) ? Number(s.wastePct) : 0;
    state.closureMeta = s.closureMeta || null;
    return true;
  } catch {
    return false;
  }
}

export function applyTheme() {
  const dark = state.theme === 'dark';
  document.documentElement.classList.toggle('dark', dark);
  el.themeIcon.textContent = dark ? '☀️' : '🌙';
  el.themeLabel.textContent = dark ? 'Светлая' : 'Тёмная';
}

export function fitView() {
  if (state.points.length === 0) {
    state.view = { cx: 2.5, cy: 2.2, zoom: 95 };
    return;
  }
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  state.points.forEach(p => {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  });
  const { w, h } = getSvgSize();
  const spanX = Math.max(0.2, maxX - minX);
  const spanY = Math.max(0.2, maxY - minY);
  const pad = 0.72;
  state.view.cx = 0.5 * (minX + maxX);
  state.view.cy = 0.5 * (minY + maxY);
  state.view.zoom = Math.max(12, Math.min(120000, Math.min((w * pad) / spanX, (h * pad) / spanY)));
}
