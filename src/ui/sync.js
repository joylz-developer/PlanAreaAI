import { clearExtraMeasuresOnGeometryChange, pushHistory } from '../core/history.js';
import { recalcAndRender } from '../core/model.js';
import { el } from '../dom.js';
import { renderWallsAndDraft } from '../render/svgRenderer.js';
import { state } from '../state.js';
import { fmtLen, fmtLenNum, unitStr } from '../utils/format.js';
import { vertexLabel } from '../utils/math.js';
import { getConnectedComponent, getEdgeDegree } from '../utils/svg.js';
import { showToast } from '../utils/ui.js';

// ==================== СИНХРОНИЗАЦИЯ ПАНЕЛЕЙ И КНОПОК ====================
export function syncToolbarUI() {
  const activeBtn = 'bg-white dark:bg-slate-700 text-sky-600 dark:text-sky-300 shadow-sm';
  const idleBtn = 'text-slate-600 dark:text-slate-300 hover:bg-white/70 dark:hover:bg-slate-700/60';
  document.querySelectorAll('.mode-btn').forEach(btn => {
    const act = btn.dataset.mode === state.mode;
    btn.className = `mode-btn px-2.5 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 whitespace-nowrap transition-colors ${act ? activeBtn : idleBtn}`;
  });
  document.querySelectorAll('.decomp-btn').forEach(btn => {
    const act = btn.dataset.decomp === state.decompMode;
    btn.className = `decomp-btn py-1.5 rounded-lg text-[11px] font-semibold transition-colors ${act ? activeBtn : idleBtn}`;
  });

  const chipCls = (on) => on
    ? 'toggle-chip px-2 py-1 rounded-lg text-[11px] font-medium border bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-400/60 transition-colors'
    : 'toggle-chip px-2 py-1 rounded-lg text-[11px] font-medium border bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400 border-slate-200 dark:border-slate-700 transition-colors';
  el.btnSnapToggle.className = chipCls(state.snapGrid);
  el.btnOrthoToggle.className = chipCls(state.snapOrtho);
  el.btnTrackToggle.className = chipCls(state.snapTrack);
  el.btnAnglesToggle.className = chipCls(state.showAngles);
  el.btnLabelsToggle.className = chipCls(state.showLabels);

  el.btnUnitToggle.textContent = unitStr();
  el.liveLengthUnit.textContent = unitStr();
  el.gridStepSelect.value = String(state.gridStep);
  el.angleStepSelect.value = String(state.angleStep);
  el.wasteSelect.value = String(state.wastePct);

  el.canvasPane.classList.remove('mode-draw', 'mode-points', 'mode-connect', 'mode-measure', 'mode-trim', 'mode-edit', 'mode-pan');
  el.canvasPane.classList.add(state.panMode ? 'mode-pan' : `mode-${state.mode}`);
  el.btnPanMode.classList.toggle('ring-2', state.panMode);
  el.btnPanMode.classList.toggle('ring-sky-500', state.panMode);

  const hints = {
    draw: state.activeVertexIdx >= 0
      ? `От ${vertexLabel(state.activeVertexIdx)}: наберите длину + Enter или кликните (Esc — открепить)`
      : 'Кликните на холсте (или внутри комнаты для выреза), чтобы начать линию',
    points: 'Клик по пустому месту — новая точка · клик по стене — разбить стену',
    connect: state.connectStartIdx >= 0
      ? `Выберите вторую точку для соединения с ${vertexLabel(state.connectStartIdx)}`
      : 'Выберите первую точку для соединения',
    measure: state.measureStart
      ? `От ${state.measureStart.label}: выберите вторую точку, середину, ⊥ или линию (Esc — сброс)`
      : 'Режим «Замер»: наведите на точку, середину или стену и кликните, чтобы нанести замер',
    trim: 'Кликните по выступающему куску пересекающейся линии, чтобы обрезать',
    edit: 'Тяните точки · кликайте размеры · тяните рамкой (синяя/зелёная) · ПКМ — меню',
  };
  el.statusHint.textContent = hints[state.mode] || '';
  updateLiveLengthBar();
}

export function updateLiveLengthBar() {
  const show = state.mode === 'draw' && state.activeVertexIdx >= 0;
  el.liveLengthWrap.classList.toggle('hidden', !show);
  el.liveLengthWrap.classList.toggle('flex', show);
  el.btnDetachVertex.classList.toggle('hidden', !show);
  if (show && document.activeElement !== el.liveLengthInput) {
    el.liveLengthInput.value = state.draftLenStr;
  }
}

export function updateSelectionBars() {
  const count = state.selectedVertices.size + state.selectedEdges.size;
  if (state.transformOp) {
    el.selectionBar.classList.add('hidden');
    el.transformBar.classList.remove('hidden');
    el.tfTitle.textContent = state.transformOp.kind === 'stretch' ? '↔ Растянуть:' : '✥ Переместить:';
    el.tfWholeWrap.classList.toggle('hidden', state.transformOp.kind !== 'move');
    el.tfDxInput.value = fmtLenNum(state.transformOp.dx);
    el.tfDyInput.value = fmtLenNum(state.transformOp.dy);
    return;
  }
  el.transformBar.classList.add('hidden');
  if (count > 0 && state.mode === 'edit') {
    el.selectionBar.classList.remove('hidden');
    el.selCountBadge.textContent = `Выделено: ${count}`;
    const canDissolve = Array.from(state.selectedVertices).some(vi => getEdgeDegree(vi) === 2);
    el.btnDissolveSel.classList.toggle('hidden', !canDissolve);
  } else {
    el.selectionBar.classList.add('hidden');
  }
}

export function startTransformOp(kind) {
  let vertSet = new Set(state.selectedVertices);
  state.selectedEdges.forEach(ei => {
    if (state.edges[ei]) { vertSet.add(state.edges[ei][0]); vertSet.add(state.edges[ei][1]); }
  });
  if (vertSet.size === 0) return;
  if (kind === 'move' && el.tfWholeShape.checked) {
    const expanded = new Set();
    vertSet.forEach(v => getConnectedComponent(v).forEach(x => expanded.add(x)));
    vertSet = expanded;
  }
  state.transformOp = {
    kind,
    basePoints: state.points.map(p => ({ x: p.x, y: p.y })),
    origVerts: vertSet,
    dx: 0, dy: 0,
    dragging: false, dragStartWorld: null,
  };
  updateSelectionBars();
  renderWallsAndDraft();
}

export function commitTransformOp() {
  if (!state.transformOp) return;
  const { basePoints, origVerts, dx, dy, kind } = state.transformOp;
  if (Math.hypot(dx, dy) > 1e-6) {
    state.points = basePoints.map((p, i) => origVerts.has(i) ? { x: p.x + dx, y: p.y + dy } : p);
    state.closureMeta = null;
    const isRigidMoveAll = kind === 'move' && origVerts.size === state.points.length;
    const cleared = isRigidMoveAll ? false : clearExtraMeasuresOnGeometryChange();
    pushHistory();
    const baseMsg = kind === 'stretch' ? `↔ Растянуто на (${fmtLen(dx)}; ${fmtLen(dy)})` : `✥ Перемещено на (${fmtLen(dx)}; ${fmtLen(dy)})`;
    showToast(cleared ? `${baseMsg} · доп. замеры сброшены` : baseMsg);
  }
  state.transformOp = null;
  recalcAndRender();
}
