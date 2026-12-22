import { fitView, pushHistory } from '../core/history.js';
import { recalcAndRender } from '../core/model.js';
import { deleteVertex, dissolveVertex, removeEdgeAt, splitEdgeAt } from '../core/topology.js';
import { el } from '../dom.js';
import { syncFictCardSelection } from '../render/sidebar.js';
import { renderAll } from '../render/svgRenderer.js';
import { state } from '../state.js';
import { openWallPopover } from './popovers.js';
import { syncToolbarUI } from './sync.js';
import { screenToWorld } from '../utils/format.js';
import { isAngleLocked, isEdgeLocked, isVertexLocked, toggleAngleLock, toggleEdgeLock, toggleVertexLock } from '../utils/locks.js';
import { edgePairKey, vertexLabel } from '../utils/math.js';
import { findEdgeNearScreen, findVertexNearScreen, getEdgeDegree, isPointInsideAnyOuterRoom } from '../utils/svg.js';
import { showToast } from '../utils/ui.js';

// ==================== КОНТЕКСТНОЕ МЕНЮ ПКМ ====================
export function openContextMenu(clientX, clientY, sx, sy) {
  const vIdx = findVertexNearScreen(sx, sy, 14);
  const eIdx = vIdx < 0 ? findEdgeNearScreen(sx, sy, 12) : -1;
  const mw = screenToWorld(sx, sy);
  const items = [];

  if (vIdx >= 0) {
    const deg = getEdgeDegree(vIdx);
    items.push({ label: `↗ Начать линию от ${vertexLabel(vIdx)}`, fn: () => { state.mode = 'draw'; state.activeVertexIdx = vIdx; state.draftLenStr = ''; syncToolbarUI(); renderAll(); } });
    items.push({ label: isVertexLocked(vIdx) ? `📍 Открепить точку ${vertexLabel(vIdx)}` : `📌 Закрепить точку ${vertexLabel(vIdx)}`, fn: () => toggleVertexLock(vIdx) });
    items.push({ label: isAngleLocked(vIdx) ? `🔓 Снять замок угла ${vertexLabel(vIdx)}` : `🔒 Закрепить угол ${vertexLabel(vIdx)}`, fn: () => toggleAngleLock(vIdx) });
    if (deg === 2) items.push({ label: `⇄ Растворить точку ${vertexLabel(vIdx)} (слить линии)`, fn: () => dissolveVertex(vIdx) });
    if (deg > 0) items.push({ label: `✂ Разорвать связи точки ${vertexLabel(vIdx)}`, fn: () => {
      state.edges = state.edges.filter(([u, v]) => u !== vIdx && v !== vIdx);
      pushHistory(); recalcAndRender(); showToast(`Связи точки ${vertexLabel(vIdx)} разорваны`);
    }});
    items.push({ label: `🗑 Удалить точку ${vertexLabel(vIdx)}`, danger: true, fn: () => deleteVertex(vIdx) });
  } else if (eIdx >= 0) {
    const [u, v] = state.edges[eIdx];
    items.push({ label: `✎ Редактировать длину ${vertexLabel(u)}–${vertexLabel(v)}`, fn: () => openWallPopover(eIdx, { x: sx, y: sy }) });
    items.push({ label: `~ Задать фиктивный размер`, fn: () => { state.selectedFictEdgeKey = edgePairKey(u, v); syncFictCardSelection(); el.fictLenInput.focus(); el.fictLenInput.select(); } });
    items.push({ label: `÷ Разбить пополам`, fn: () => { splitEdgeAt(eIdx, { x: 0.5 * (state.points[u].x + state.points[v].x), y: 0.5 * (state.points[u].y + state.points[v].y) }); pushHistory(); recalcAndRender(); } });
    items.push({ label: isEdgeLocked(u, v) ? '🔓 Снять замок длины' : '🔒 Закрепить длину', fn: () => toggleEdgeLock(u, v) });
    items.push({ label: `🗑 Удалить линию ${vertexLabel(u)}–${vertexLabel(v)}`, danger: true, fn: () => { removeEdgeAt(eIdx); pushHistory(); recalcAndRender(); } });
  } else {
    if (isPointInsideAnyOuterRoom(mw)) {
      items.push({ label: '✂ Начать вырез здесь', fn: () => {
        const ni = state.points.length;
        const pt = state.snapGrid ? { x: Math.round(mw.x / state.gridStep) * state.gridStep, y: Math.round(mw.y / state.gridStep) * state.gridStep } : mw;
        state.points.push(pt);
        state.mode = 'draw';
        state.activeVertexIdx = ni;
        state.draftLenStr = '';
        pushHistory(); syncToolbarUI(); recalcAndRender();
      }});
    }
    items.push({ label: '• Поставить точку здесь', fn: () => {
      const pt = state.snapGrid ? { x: Math.round(mw.x / state.gridStep) * state.gridStep, y: Math.round(mw.y / state.gridStep) * state.gridStep } : mw;
      state.points.push(pt);
      pushHistory(); recalcAndRender();
    }});
    items.push({ label: '⊡ Вписать весь чертёж', fn: () => { fitView(); renderAll(); } });
    if (state.selectedVertices.size > 0 || state.selectedEdges.size > 0) {
      items.push({ label: '✕ Снять выделение', fn: () => { state.selectedVertices.clear(); state.selectedEdges.clear(); renderAll(); } });
    }
  }

  el.ctxMenu.innerHTML = '';
  items.forEach(it => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = `w-full text-left px-3 py-1.5 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors ${it.danger ? 'text-rose-600 dark:text-rose-400 font-medium' : ''}`;
    b.textContent = it.label;
    b.addEventListener('click', () => { el.ctxMenu.classList.add('hidden'); it.fn(); });
    el.ctxMenu.appendChild(b);
  });
  el.ctxMenu.classList.remove('hidden');
  const mwW = 220, mwH = items.length * 32 + 12;
  el.ctxMenu.style.left = `${Math.min(window.innerWidth - mwW - 8, Math.max(8, clientX))}px`;
  el.ctxMenu.style.top = `${Math.min(window.innerHeight - mwH - 8, Math.max(8, clientY))}px`;
}
