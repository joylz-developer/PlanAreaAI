import { clearExtraMeasuresOnGeometryChange, pushHistory } from './history.js';
import { recalcAndRender } from './model.js';
import { removeEdgeAt } from './topology.js';
import { GEO } from '../geometry/core.js';
import { state } from '../state.js';
import { screenToWorld } from '../utils/format.js';
import { edgePairKey } from '../utils/math.js';
import { findEdgeNearScreen } from '../utils/svg.js';
import { showToast } from '../utils/ui.js';

// ==================== ИНСТРУМЕНТ «ОБРЕЗАТЬ» (AutoCAD TRIM) ====================
export function computeTrimHover(sx, sy) {
  const eIdx = findEdgeNearScreen(sx, sy, 12);
  if (eIdx < 0) return null;
  const [u, v] = state.edges[eIdx];
  const a = state.points[u], b = state.points[v];
  const mw = screenToWorld(sx, sy);
  const clickT = GEO.pointToSegDist(mw, a, b).t;

  // Ищем ВСЕ пересечения этой линии с остальными линиями
  const cuts = [{ t: 0, pt: a, otherEdgeIdx: -1 }, { t: 1, pt: b, otherEdgeIdx: -1 }];
  state.edges.forEach(([ou, ov], oi) => {
    if (oi === eIdx) return;
    const c = state.points[ou], d = state.points[ov];
    if (ou === u || ou === v || ov === u || ov === v) return;
    const hit = GEO.segmentsIntersect(a, b, c, d, true);
    if (hit) cuts.push({ t: hit.t, pt: { x: hit.x, y: hit.y }, otherEdgeIdx: oi, otherT: hit.u });
  });
  cuts.sort((x, y) => x.t - y.t);

  // Находим интервал, куда кликнул курсор
  let segI = 0;
  for (let i = 0; i < cuts.length - 1; i++) {
    if (clickT >= cuts[i].t - 1e-6 && clickT <= cuts[i + 1].t + 1e-6) { segI = i; break; }
  }
  return {
    edgeIdx: eIdx,
    u, v,
    leftCut: cuts[segI],
    rightCut: cuts[segI + 1],
    isWholeEdge: cuts.length === 2,
  };
}

export function applyTrim(info) {
  if (!info) return;
  const { edgeIdx, u, v, leftCut, rightCut, isWholeEdge } = info;
  if (isWholeEdge) {
    removeEdgeAt(edgeIdx);
    pushHistory();
    recalcAndRender();
    showToast('Линия удалена (пересечений не было)');
    return;
  }

  // Собираем новые точки на пересечениях (чтобы образовалась общая точка фигуры!)
  const newEdgesToSplit = new Map(); // otherEdgeIdx -> [newPtIdx...]
  let leftIdx = u, rightIdx = v;

  if (leftCut.otherEdgeIdx >= 0) {
    leftIdx = state.points.length;
    state.points.push({ x: leftCut.pt.x, y: leftCut.pt.y });
    if (!newEdgesToSplit.has(leftCut.otherEdgeIdx)) newEdgesToSplit.set(leftCut.otherEdgeIdx, []);
    newEdgesToSplit.get(leftCut.otherEdgeIdx).push({ idx: leftIdx, t: leftCut.otherT });
  }
  if (rightCut.otherEdgeIdx >= 0) {
    rightIdx = state.points.length;
    state.points.push({ x: rightCut.pt.x, y: rightCut.pt.y });
    if (!newEdgesToSplit.has(rightCut.otherEdgeIdx)) newEdgesToSplit.set(rightCut.otherEdgeIdx, []);
    newEdgesToSplit.get(rightCut.otherEdgeIdx).push({ idx: rightIdx, t: rightCut.otherT });
  }

  // Заменяем обрезаемое ребро оставшимися частями
  const replacements = [];
  if (leftCut.otherEdgeIdx >= 0) replacements.push([u, leftIdx]);
  if (rightCut.otherEdgeIdx >= 0) replacements.push([rightIdx, v]);

  // Обновляем список рёбер с учётом разрезанных пересекающихся стен
  const nextEdges = [];
  state.edges.forEach(([eu, ev], idx) => {
    if (idx === edgeIdx) {
      state.lockedEdges.delete(edgePairKey(eu, ev));
      replacements.forEach(r => nextEdges.push(r));
    } else if (newEdgesToSplit.has(idx)) {
      state.lockedEdges.delete(edgePairKey(eu, ev));
      const list = newEdgesToSplit.get(idx).sort((p, q) => p.t - q.t);
      let cur = eu;
      list.forEach(item => { nextEdges.push([cur, item.idx]); cur = item.idx; });
      nextEdges.push([cur, ev]);
    } else {
      nextEdges.push([eu, ev]);
    }
  });
  state.edges = nextEdges.filter(([a, b]) => a !== b);
  state.hoverTrimInfo = null;
  state.closureMeta = null;
  const cleared = clearExtraMeasuresOnGeometryChange();
  pushHistory();
  recalcAndRender();
  showToast(cleared
    ? '✂ Линия обрезана (доп. замеры сброшены)'
    : '✂ Линия обрезана, создана общая точка пересечения');
}
