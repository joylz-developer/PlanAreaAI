import { pushHistory } from '../core/history.js';
import { recalcAndRender } from '../core/model.js';
import { GEO } from '../geometry/core.js';
import { state } from '../state.js';
import { edgePairKey, vertexLabel } from './math.js';
import { showToast } from './ui.js';

export function isEdgeLocked(u, v) { return state.lockedEdges.has(edgePairKey(u, v)); }
export function toggleEdgeLock(u, v) {
  const k = edgePairKey(u, v);
  if (state.lockedEdges.has(k)) state.lockedEdges.delete(k);
  else state.lockedEdges.add(k);
  pushHistory();
  recalcAndRender();
  showToast(state.lockedEdges.has(k) ? `🔒 Длина ${vertexLabel(u)}–${vertexLabel(v)} закреплена` : `🔓 Закрепление ${vertexLabel(u)}–${vertexLabel(v)} снято`);
}
export function isAngleLocked(vIdx) { return state.lockedAngles.has(vIdx); }
export function toggleAngleLock(vIdx) {
  if (state.lockedAngles.has(vIdx)) state.lockedAngles.delete(vIdx);
  else state.lockedAngles.add(vIdx);
  pushHistory();
  recalcAndRender();
  showToast(state.lockedAngles.has(vIdx) ? `🔒 Угол ${vertexLabel(vIdx)} закреплён` : `🔓 Закрепление угла ${vertexLabel(vIdx)} снято`);
}
export function clearAllLocks() {
  state.lockedEdges.clear();
  state.lockedAngles.clear();
  pushHistory();
  recalcAndRender();
  showToast('Все закрепления сняты');
}

export function isEdgeFictActive(u, v) {
  if (!state.fictEnabled || u < 0 || v < 0) return false;
  const entry = state.fictEdges[edgePairKey(u, v)];
  return !!(entry && entry.enabled && Number.isFinite(entry.len) && entry.len > 0);
}
export function getEffectiveEdgeLength(u, v, geomLen) {
  if (isEdgeFictActive(u, v)) return state.fictEdges[edgePairKey(u, v)].len;
  return geomLen;
}
// Проверяет, перекрывает ли отрезок (pa, pb) какие-либо фиктивные линии
export function getEffectiveSegmentLength(pa, pb) {
  const geomLen = GEO.dist(pa, pb);
  if (!state.fictEnabled) return { hasFict: false, len: geomLen };
  if (pa.vIdx >= 0 && pb.vIdx >= 0 && isEdgeFictActive(pa.vIdx, pb.vIdx)) {
    return { hasFict: true, len: state.fictEdges[edgePairKey(pa.vIdx, pb.vIdx)].len };
  }
  const dx = pb.x - pa.x, dy = pb.y - pa.y;
  if (geomLen < 1e-6) return { hasFict: false, len: 0 };
  const dirX = dx / geomLen, dirY = dy / geomLen;
  let delta = 0;
  let matched = false;
  for (const [u, v] of state.edges) {
    if (!isEdgeFictActive(u, v)) continue;
    const p1 = state.points[u], p2 = state.points[v];
    if (!GEO.sameLine(pa, pb, p1, p2, 0.008)) continue;
    const t1 = (p1.x - pa.x) * dirX + (p1.y - pa.y) * dirY;
    const t2 = (p2.x - pa.x) * dirX + (p2.y - pa.y) * dirY;
    const lo = Math.max(0, Math.min(t1, t2));
    const hi = Math.min(geomLen, Math.max(t1, t2));
    const edgeLen = GEO.dist(p1, p2);
    if (hi - lo > 0.005 && edgeLen > 0.005) {
      const frac = (hi - lo) / edgeLen;
      const fictLen = state.fictEdges[edgePairKey(u, v)].len;
      delta += (fictLen - edgeLen) * frac;
      matched = true;
    }
  }
  return { hasFict: matched, len: Math.max(0.001, geomLen + delta) };
}

export function getEdgeFictEntry(u, v) {
  if (u < 0 || v < 0) return null;
  return state.fictEdges[edgePairKey(u, v)] || null;
}
