import { clearExtraMeasuresOnGeometryChange, pushHistory } from '../core/history.js';
import { recalcAndRender } from '../core/model.js';
import { el } from '../dom.js';
import { renderWallsAndDraft } from '../render/svgRenderer.js';
import { state } from '../state.js';
import { fmtLen, fmtLenNum, unitStr } from '../utils/format.js';
import { enforceLockedEdgesTransform, isAngleLocked, isVertexLocked } from '../utils/locks.js';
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
    if (el.btnPinSel) {
      const hasVerts = state.selectedVertices.size > 0;
      el.btnPinSel.classList.toggle('hidden', !hasVerts);
      if (hasVerts) {
        const allPinned = Array.from(state.selectedVertices).every(vi => isVertexLocked(vi));
        el.btnPinSel.textContent = allPinned ? '📍 Открепить' : '📌 Закрепить';
      }
    }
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

// Вычисляет новые координаты точек для Stretch / Move с учётом закреплённых углов 🔒.
// Если перемещаемая линия смежна с закреплённым углом (на своём или соседнем узле),
// её концы скользят вдоль направлений закреплённых смежных стен, сохраняя углы точными.
export function computeConstrainedTransformPoints(basePoints, origVerts, dx, dy) {
  const movableVerts = new Set();
  origVerts.forEach(vi => {
    if (!isVertexLocked(vi)) movableVerts.add(vi);
  });
  const result = basePoints.map((p, i) => movableVerts.has(i) ? { x: p.x + dx, y: p.y + dy } : { x: p.x, y: p.y });
  if (Math.hypot(dx, dy) < 1e-8) return result;
  if (movableVerts.size === 0 || movableVerts.size >= basePoints.length) return result;

  // Строим список смежности для текущего графа стен
  const adj = new Map();
  state.edges.forEach(([u, v]) => {
    if (!adj.has(u)) adj.set(u, []);
    if (!adj.has(v)) adj.set(v, []);
    adj.get(u).push(v);
    adj.get(v).push(u);
  });

  // Для каждой перемещаемой точки собираем ограничивающие прямые (направления смежных неподвижных стен с 🔒)
  const constraintLines = new Map();
  movableVerts.forEach(vi => {
    const nbrs = adj.get(vi) || [];
    const fixedNbrs = nbrs.filter(n => !movableVerts.has(n));
    const movedNbrs = nbrs.filter(n => movableVerts.has(n));
    const lines = [];
    fixedNbrs.forEach(fn => {
      const pf = basePoints[fn], pm = basePoints[vi];
      if (!pf || !pm) return;
      const vx = pm.x - pf.x, vy = pm.y - pf.y;
      const len = Math.hypot(vx, vy);
      if (len < 1e-6) return;
      const angleAtFixed = isAngleLocked(fn);
      const angleAtMoved = isAngleLocked(vi) && movedNbrs.length > 0;
      if (angleAtFixed || angleAtMoved) {
        lines.push({ p: pf, dx: vx / len, dy: vy / len, fn });
      }
    });
    if (lines.length > 0) constraintLines.set(vi, lines);
  });

  if (constraintLines.size === 0) {
    return enforceLockedEdgesTransform(basePoints, result, movableVerts, constraintLines);
  }

  const intersectLines = (p1, d1x, d1y, p2, d2x, d2y) => {
    const det = d1x * d2y - d1y * d2x;
    if (Math.abs(det) < 1e-4) return null;
    const rx = p2.x - p1.x, ry = p2.y - p1.y;
    const t = (rx * d2y - ry * d2x) / det;
    return { x: p1.x + d1x * t, y: p1.y + d1y * t };
  };

  const projectOntoLine = (pt, line) => {
    const t = (pt.x - line.p.x) * line.dx + (pt.y - line.p.y) * line.dy;
    return { x: line.p.x + line.dx * t, y: line.p.y + line.dy * t };
  };

  const hasNonParallelLines = (lines) => {
    if (lines.length < 2) return false;
    for (let i = 0; i < lines.length; i++) {
      for (let j = i + 1; j < lines.length; j++) {
        if (Math.abs(lines[i].dx * lines[j].dy - lines[i].dy * lines[j].dx) > 1e-3) return true;
      }
    }
    return false;
  };

  // Проходимся по каждой компоненте связности внутри movableVerts
  const visited = new Set();
  movableVerts.forEach(startV => {
    if (visited.has(startV)) return;
    const comp = [];
    const queue = [startV];
    visited.add(startV);
    while (queue.length) {
      const cur = queue.shift();
      comp.push(cur);
      (adj.get(cur) || []).forEach(n => {
        if (movableVerts.has(n) && !visited.has(n)) { visited.add(n); queue.push(n); }
      });
    }

    const constrainedInComp = comp.filter(v => constraintLines.has(v));
    if (constrainedInComp.length === 0) return;

    // 1) Одна точка (без смежных перемещаемых вершин)
    if (comp.length === 1) {
      const v = comp[0];
      const lines = constraintLines.get(v);
      if (hasNonParallelLines(lines)) {
        result[v] = { x: basePoints[v].x, y: basePoints[v].y };
      } else {
        result[v] = projectOntoLine({ x: basePoints[v].x + dx, y: basePoints[v].y + dy }, lines[0]);
      }
      return;
    }

    // 2) Перемещение линии (или цепочки вершин)
    const resolved = new Map();
    constrainedInComp.forEach(v => {
      const lines = constraintLines.get(v);
      if (hasNonParallelLines(lines)) {
        resolved.set(v, { x: basePoints[v].x, y: basePoints[v].y });
        return;
      }
      const line = lines[0];
      const shiftedPt = { x: basePoints[v].x + dx, y: basePoints[v].y + dy };
      const movedNbrs = (adj.get(v) || []).filter(n => movableVerts.has(n));
      if (movedNbrs.length > 0) {
        const m2 = movedNbrs[0];
        const ex = basePoints[m2].x - basePoints[v].x;
        const ey = basePoints[m2].y - basePoints[v].y;
        const elen = Math.hypot(ex, ey);
        if (elen > 1e-6) {
          const hit = intersectLines(shiftedPt, ex / elen, ey / elen, line.p, line.dx, line.dy);
          if (hit) { resolved.set(v, hit); return; }
        }
      }
      resolved.set(v, projectOntoLine(shiftedPt, line));
    });

    resolved.forEach((pt, v) => { result[v] = pt; });

    // Для свободных вершин той же компоненты сохраняем форму/длину перемещаемой линии:
    // сдвигаем их на тот же вектор, что и ближайшая ограниченная вершина.
    const unconstrained = comp.filter(v => !resolved.has(v));
    if (unconstrained.length > 0 && resolved.size > 0) {
      const refV = constrainedInComp[0];
      const cdx = result[refV].x - basePoints[refV].x;
      const cdy = result[refV].y - basePoints[refV].y;
      unconstrained.forEach(v => {
        result[v] = { x: basePoints[v].x + cdx, y: basePoints[v].y + cdy };
      });
    }
  });

  return enforceLockedEdgesTransform(basePoints, result, movableVerts, constraintLines);
}

export function commitTransformOp() {
  if (!state.transformOp) return;
  const { basePoints, origVerts, dx, dy, kind } = state.transformOp;
  if (Math.hypot(dx, dy) > 1e-6) {
    const nextPts = computeConstrainedTransformPoints(basePoints, origVerts, dx, dy);
    const actuallyMoved = nextPts.some((p, i) => Math.hypot(p.x - basePoints[i].x, p.y - basePoints[i].y) > 1e-6);
    if (actuallyMoved) {
      state.points = nextPts;
      state.closureMeta = null;
      const isRigidMoveAll = kind === 'move' && origVerts.size === state.points.length;
      const cleared = isRigidMoveAll ? false : clearExtraMeasuresOnGeometryChange();
      pushHistory();
      const firstV = Array.from(origVerts)[0];
      const effDx = firstV !== undefined ? nextPts[firstV].x - basePoints[firstV].x : dx;
      const effDy = firstV !== undefined ? nextPts[firstV].y - basePoints[firstV].y : dy;
      const baseMsg = kind === 'stretch' ? `↔ Растянуто на (${fmtLen(effDx)}; ${fmtLen(effDy)})` : `✥ Перемещено на (${fmtLen(effDx)}; ${fmtLen(effDy)})`;
      showToast(cleared ? `${baseMsg} · доп. замеры сброшены` : baseMsg);
    }
  }
  state.transformOp = null;
  recalcAndRender();
}
