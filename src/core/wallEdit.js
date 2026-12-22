import { clearExtraMeasuresOnGeometryChange, pushHistory } from './history.js';
import { recalcAndRender } from './model.js';
import { GEO } from '../geometry/core.js';
import { state } from '../state.js';
import { closeWallPopover } from '../ui/popovers.js';
import { fmtAngle, fmtLen } from '../utils/format.js';
import { isAngleLocked, isEdgeLocked, isVertexLocked } from '../utils/locks.js';
import { edgePairKey, vertexLabel } from '../utils/math.js';
import { showToast } from '../utils/ui.js';

// ==================== НАПРАВЛЕННОЕ РЕДАКТИРОВАНИЕ СТЕН И КОНФЛИКТЫ ====================
export function planWallEdit(edgeIdx, newLen, dir, detachMode) {
  if (edgeIdx < 0 || edgeIdx >= state.edges.length) return null;
  const [u, v] = state.edges[edgeIdx];
  const pU = state.points[u], pV = state.points[v];
  const oldLen = GEO.dist(pU, pV);
  if (oldLen < 1e-6 || !Number.isFinite(newLen) || newLen <= 0.0005) return null;

  const ux = (pV.x - pU.x) / oldLen, uy = (pV.y - pU.y) / oldLen;
  const delta = newLen - oldLen;
  let moveU = { x: 0, y: 0 }, moveV = { x: 0, y: 0 };
  if (dir === 'u') moveU = { x: -ux * delta, y: -uy * delta };
  else if (dir === 'v') moveV = { x: ux * delta, y: uy * delta };
  else {
    moveU = { x: -ux * delta * 0.5, y: -uy * delta * 0.5 };
    moveV = { x: ux * delta * 0.5, y: uy * delta * 0.5 };
  }

  const newPoints = state.points.map(p => ({ x: p.x, y: p.y }));
  const movedVerts = new Set();
  if (Math.hypot(moveU.x, moveU.y) > 1e-6) { newPoints[u].x += moveU.x; newPoints[u].y += moveU.y; movedVerts.add(u); }
  if (Math.hypot(moveV.x, moveV.y) > 1e-6) { newPoints[v].x += moveV.x; newPoints[v].y += moveV.y; movedVerts.add(v); }

  const gaps = [];
  const violations = [];

  // Режим «Не менять соседей (при конфликте разорвать)»
  if (detachMode) {
    state.edges.forEach(([a, b], i) => {
      if (i === edgeIdx) return;
      if (movedVerts.has(a)) gaps.push({ from: state.points[a], to: newPoints[a], edgeIdx: i, vIdx: a, len: GEO.dist(state.points[a], newPoints[a]) });
      if (movedVerts.has(b)) gaps.push({ from: state.points[b], to: newPoints[b], edgeIdx: i, vIdx: b, len: GEO.dist(state.points[b], newPoints[b]) });
    });
    if (gaps.length > 0) {
      violations.push(`Будет разорвано соединений: ${gaps.length} (макс. разрыв ${fmtLen(Math.max(...gaps.map(g => g.len)))})`);
    }
    return {
      edgeIdx, u, v, newLen, dir, detachMode, newPoints, movedVerts,
      gaps, violations, isConflict: gaps.length > 0, isHardBreak: true,
    };
  }

  // Умное распространение сдвига вдоль закреплённых углов (например, прямоугольник с 🔒 90°)
  const propagated = new Set([u, v]);
  const shiftMap = new Map();
  if (movedVerts.has(u)) shiftMap.set(u, moveU);
  if (movedVerts.has(v)) shiftMap.set(v, moveV);

  const q = Array.from(movedVerts);
  const checkedEdges = new Set([edgeIdx]);
  while (q.length) {
    const cur = q.shift();
    const s = shiftMap.get(cur);
    state.edges.forEach(([a, b], ei) => {
      if (checkedEdges.has(ei)) return;
      if (a !== cur && b !== cur) return;
      const other = a === cur ? b : a;
      if (propagated.has(other)) return;
      const ox = state.points[other].x - state.points[cur].x;
      const oy = state.points[other].y - state.points[cur].y;
      const oLen = Math.hypot(ox, oy);
      if (oLen < 1e-6) return;
      const dot = (ox * ux + oy * uy) / oLen;
      // Если угол закреплён и смежная стена перпендикулярна — тянем соседнюю точку следом!
      if (isAngleLocked(cur) && Math.abs(dot) < 0.08) {
        newPoints[other].x += s.x;
        newPoints[other].y += s.y;
        shiftMap.set(other, s);
        propagated.add(other);
        movedVerts.add(other);
        checkedEdges.add(ei);
        q.push(other);
      }
    });
  }

  // Проверяем нарушения закреплённых длин стен
  state.edges.forEach(([a, b], i) => {
    if (i === edgeIdx) return;
    if (!isEdgeLocked(a, b)) return;
    const origL = GEO.dist(state.points[a], state.points[b]);
    const nextL = GEO.dist(newPoints[a], newPoints[b]);
    if (Math.abs(nextL - origL) > 0.002) {
      violations.push(`Стена ${vertexLabel(a)}–${vertexLabel(b)} закреплена (${fmtLen(origL)} → ${fmtLen(nextL)})`);
      gaps.push({
        from: movedVerts.has(a) ? state.points[a] : state.points[b],
        to: movedVerts.has(a) ? newPoints[a] : newPoints[b],
        edgeIdx: i, vIdx: movedVerts.has(a) ? a : b, len: Math.abs(nextL - origL),
      });
    }
  });

  // Проверяем нарушения закреплённых углов
  state.lockedAngles.forEach(vi => {
    const nbrs = [];
    state.edges.forEach(([a, b]) => {
      if (a === vi) nbrs.push(b);
      else if (b === vi) nbrs.push(a);
    });
    if (nbrs.length !== 2) return;
    const angCalc = (pts) => {
      const p = pts[vi], q1 = pts[nbrs[0]], q2 = pts[nbrs[1]];
      const v1x = q1.x - p.x, v1y = q1.y - p.y, v2x = q2.x - p.x, v2y = q2.y - p.y;
      const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
      if (l1 < 1e-6 || l2 < 1e-6) return 0;
      return (Math.acos(Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)))) * 180) / Math.PI;
    };
    const aOld = angCalc(state.points), aNew = angCalc(newPoints);
    if (Math.abs(aNew - aOld) > 0.5) {
      violations.push(`Угол ${vertexLabel(vi)} закреплён (${fmtAngle(aOld)}° → ${fmtAngle(aNew)}°)`);
      if (movedVerts.has(vi)) {
        gaps.push({ from: state.points[vi], to: newPoints[vi], edgeIdx: -1, vIdx: vi, len: GEO.dist(state.points[vi], newPoints[vi]) });
      }
    }
  });

  // Проверяем нарушения закреплённых точек 📌
  movedVerts.forEach(vi => {
    if (!isVertexLocked(vi)) return;
    const shift = GEO.dist(state.points[vi], newPoints[vi]);
    if (shift > 0.001) {
      violations.push(`Точка ${vertexLabel(vi)} закреплена 📌 (сдвиг на ${fmtLen(shift)})`);
      gaps.push({ from: state.points[vi], to: newPoints[vi], edgeIdx: -1, vIdx: vi, len: shift });
    }
  });

  return {
    edgeIdx, u, v, newLen, dir, detachMode: false, newPoints, movedVerts,
    gaps, violations, isConflict: violations.length > 0, isHardBreak: false,
  };
}

export function applyBrokenWallPlan(plan) {
  if (!plan) return;
  const { edgeIdx, u, v, newPoints, movedVerts } = plan;
  // Отсоединяем редактируемое ребро от смежных стен на сдвинутых точках
  const newU = movedVerts.has(u) ? state.points.length : u;
  if (movedVerts.has(u)) state.points.push({ x: newPoints[u].x, y: newPoints[u].y });
  const newV = movedVerts.has(v) ? state.points.length : v;
  if (movedVerts.has(v)) state.points.push({ x: newPoints[v].x, y: newPoints[v].y });

  // Переносим фиктивное значение на новое ребро
  const oldFict = state.fictEdges[edgePairKey(u, v)];
  if (oldFict) {
    delete state.fictEdges[edgePairKey(u, v)];
    state.fictEdges[edgePairKey(newU, newV)] = oldFict;
  }
  const wasLocked = state.lockedEdges.delete(edgePairKey(u, v));
  state.edges[edgeIdx] = [newU, newV];
  if (wasLocked) state.lockedEdges.add(edgePairKey(newU, newV));

  state.closureMeta = null;
  const cleared = clearExtraMeasuresOnGeometryChange();
  closeWallPopover();
  pushHistory();
  recalcAndRender();
  showToast(cleared
    ? '⚠ Контур разорван (доп. замеры сброшены)'
    : '⚠ Контур разорван по вашему выбору (фиктивные размеры сохранены)');
}

export function applyWallLengthChange(plan) {
  if (!plan) return;
  state.points = plan.newPoints;
  state.closureMeta = null;
  const cleared = clearExtraMeasuresOnGeometryChange();
  closeWallPopover();
  pushHistory();
  recalcAndRender();
  showToast(cleared
    ? `Стена ${vertexLabel(plan.u)}–${vertexLabel(plan.v)}: ${fmtLen(plan.newLen)} · доп. замеры сброшены`
    : `Стена ${vertexLabel(plan.u)}–${vertexLabel(plan.v)}: ${fmtLen(plan.newLen)}`);
}
