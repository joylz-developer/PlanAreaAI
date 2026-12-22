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
export function isVertexLocked(vIdx) { return state.lockedVertices.has(vIdx); }
export function toggleVertexLock(vIdx) {
  if (state.lockedVertices.has(vIdx)) state.lockedVertices.delete(vIdx);
  else state.lockedVertices.add(vIdx);
  pushHistory();
  recalcAndRender();
  showToast(state.lockedVertices.has(vIdx) ? `📌 Точка ${vertexLabel(vIdx)} закреплена` : `Точка ${vertexLabel(vIdx)} откреплена`);
}
export function clearAllLocks() {
  state.lockedEdges.clear();
  state.lockedAngles.clear();
  state.lockedVertices.clear();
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

// ==================== PBD-РЕШАТЕЛЬ ДЛЯ ВРАЩЕНИЯ СВЯЗАННЫХ ЗАКРЕПЛЁННЫХ ЛИНИЙ ====================
function buildLockedAdjacency() {
  const adj = new Map();
  state.edges.forEach(([u, v]) => {
    if (!isEdgeLocked(u, v)) return;
    if (!adj.has(u)) adj.set(u, []);
    if (!adj.has(v)) adj.set(v, []);
    adj.get(u).push(v);
    adj.get(v).push(u);
  });
  return adj;
}

function collectAngleChordConstraints(vertsSet, lockedAdj, points) {
  const constraints = [];
  const seen = new Set();
  const addChord = (a, b) => {
    const k = edgePairKey(a, b);
    if (seen.has(k)) return;
    const len = GEO.dist(points[a], points[b]);
    if (len < 1e-6) return;
    seen.add(k);
    constraints.push({ u: a, v: b, len });
  };
  vertsSet.forEach(vi => {
    if (!state.lockedAngles.has(vi)) return;
    const nbrs = lockedAdj.get(vi) || [];
    if (nbrs.length < 2) return;
    if (nbrs.length === 2) {
      addChord(nbrs[0], nbrs[1]);
      return;
    }
    const pv = points[vi];
    const sorted = [...nbrs].sort((a, b) =>
      Math.atan2(points[a].y - pv.y, points[a].x - pv.x) -
      Math.atan2(points[b].y - pv.y, points[b].x - pv.x)
    );
    for (let i = 0; i < sorted.length; i++) {
      addChord(sorted[i], sorted[(i + 1) % sorted.length]);
    }
  });
  return constraints;
}

function projectDistance(pts, u, v, targetLen, wU, wV) {
  const wSum = wU + wV;
  if (wSum <= 0) return 0;
  const pU = pts[u], pV = pts[v];
  const dx = pV.x - pU.x, dy = pV.y - pU.y;
  const d = Math.hypot(dx, dy);
  if (d < 1e-9) return 0;
  const err = d - targetLen;
  if (Math.abs(err) < 1e-12) return 0;
  const corr = err / (d * wSum);
  if (wU > 0) { pU.x += dx * corr * wU; pU.y += dy * corr * wU; }
  if (wV > 0) { pV.x -= dx * corr * wV; pV.y -= dy * corr * wV; }
  return Math.abs(err);
}

// Снимок исходных длин закреплённых рёбер и хорд закреплённых углов на pointerdown,
// чтобы исключить накопление погрешности за десятки кадров перетаскивания.
export function createLockedDragSnapshot(dragIdx) {
  if (isVertexLocked(dragIdx)) return null;
  const lockedAdj = buildLockedAdjacency();
  if (!lockedAdj.has(dragIdx)) return null;

  const distHops = new Map([[dragIdx, 0]]);
  const queue = [dragIdx];
  const compSet = new Set([dragIdx]);
  while (queue.length > 0) {
    const cur = queue.shift();
    const d = distHops.get(cur);
    (lockedAdj.get(cur) || []).forEach(n => {
      if (!compSet.has(n)) {
        compSet.add(n);
        distHops.set(n, d + 1);
        queue.push(n);
      }
    });
  }

  // Если в компоненте есть закреплённые точки 📌 — якорями становятся именно они.
  // Иначе якорь — наиболее удалённая от dragIdx вершина компоненты.
  const pinnedInComp = new Set();
  compSet.forEach(vi => {
    if (isVertexLocked(vi)) pinnedInComp.add(vi);
  });

  let anchor = dragIdx;
  let anchors;
  const hasPinned = pinnedInComp.size > 0;
  if (hasPinned) {
    anchors = pinnedInComp;
    anchor = Array.from(pinnedInComp)[0];
  } else {
    let bestHops = -1;
    let bestDist = -1;
    compSet.forEach(vi => {
      if (vi === dragIdx) return;
      const hops = distHops.get(vi);
      const euclid = GEO.dist(state.points[dragIdx], state.points[vi]);
      if (hops > bestHops || (hops === bestHops && euclid > bestDist + 1e-9)) {
        bestHops = hops;
        bestDist = euclid;
        anchor = vi;
      }
    });
    anchors = new Set([anchor]);
  }

  const compEdges = [];
  state.edges.forEach(([u, v]) => {
    if (!isEdgeLocked(u, v)) return;
    if (compSet.has(u) && compSet.has(v)) {
      compEdges.push({ u, v, len: GEO.dist(state.points[u], state.points[v]) });
    }
  });

  const angConstraints = collectAngleChordConstraints(compSet, lockedAdj, state.points);

  return {
    dragIdx,
    anchor,
    anchors,
    hasPinned,
    comp: Array.from(compSet),
    compEdges,
    angConstraints,
  };
}

// Решает позиции вершин компоненты при перетаскивании dragIdx к target.
// Фаза 1 тянет форму за курсором (dragIdx зафиксирован на target),
// фаза 2 отпускает dragIdx, чтобы все длины и закреплённые углы остались точными.
export function solveLockedEdgesDrag(snap, target, currentPoints = state.points) {
  const pts = currentPoints.map(p => ({ x: p.x, y: p.y }));
  if (snap.anchors && snap.anchors.has(snap.dragIdx)) return { points: pts, maxError: 0 };
  pts[snap.dragIdx] = { x: target.x, y: target.y };

  const allConstraints = snap.compEdges.concat(snap.angConstraints);
  const compWeights = (fixDrag) => {
    const w = new Map();
    snap.comp.forEach(vi => {
      if (snap.anchors ? snap.anchors.has(vi) : vi === snap.anchor) w.set(vi, 0);
      else if (fixDrag && vi === snap.dragIdx) w.set(vi, 0);
      else w.set(vi, 1);
    });
    return w;
  };

  const runPass = (iters, fixDrag) => {
    const w = compWeights(fixDrag);
    let maxErr = 0;
    for (let it = 0; it < iters; it++) {
      maxErr = 0;
      for (let i = 0; i < allConstraints.length; i++) {
        const c = allConstraints[i];
        const e = projectDistance(pts, c.u, c.v, c.len, w.get(c.u) || 0, w.get(c.v) || 0);
        if (e > maxErr) maxErr = e;
      }
      if (maxErr < 1e-9) break;
    }
    return maxErr;
  };

  runPass(60, true);
  let err = runPass(60, false);
  if (err > 1e-5) {
    err = runPass(120, false);
  }
  return { points: pts, maxError: err };
}

// Ограничивает перемещение/растяжение (Move/Stretch) закреплёнными длинами рёбер.
// Неперемещаемые и закреплённые точки (!origVerts || isVertexLocked) остаются на месте (вес 0),
// закреплённые углы (chord + constraintLines) сохраняются одновременно с длинами.
export function enforceLockedEdgesTransform(basePoints, nextPts, origVerts, constraintLines = null) {
  if (!state.lockedEdges || state.lockedEdges.size === 0) return nextPts;
  if (!origVerts || origVerts.size === 0) return nextPts;

  const lockedAdj = buildLockedAdjacency();
  const edgeConstraints = [];
  const activeVerts = new Set(origVerts);
  state.edges.forEach(([u, v]) => {
    if (!isEdgeLocked(u, v)) return;
    if (!origVerts.has(u) && !origVerts.has(v)) return;
    edgeConstraints.push({ u, v, len: GEO.dist(basePoints[u], basePoints[v]) });
    activeVerts.add(u);
    activeVerts.add(v);
  });

  if (edgeConstraints.length === 0) return nextPts;

  const angConstraints = collectAngleChordConstraints(activeVerts, lockedAdj, basePoints)
    .filter(c => origVerts.has(c.u) || origVerts.has(c.v));
  const allConstraints = edgeConstraints.concat(angConstraints);

  const pts = nextPts.map(p => ({ x: p.x, y: p.y }));
  const weightOf = (vi) => (origVerts.has(vi) && !isVertexLocked(vi)) ? 1 : 0;

  const projectLines = () => {
    if (!constraintLines || constraintLines.size === 0) return 0;
    let maxLineErr = 0;
    constraintLines.forEach((lines, vi) => {
      if (!origVerts.has(vi) || !lines || lines.length === 0) return;
      const p = pts[vi];
      let hasNonParallel = false;
      for (let i = 0; i < lines.length && !hasNonParallel; i++) {
        for (let j = i + 1; j < lines.length; j++) {
          if (Math.abs(lines[i].dx * lines[j].dy - lines[i].dy * lines[j].dx) > 1e-3) {
            hasNonParallel = true;
            break;
          }
        }
      }
      if (hasNonParallel) {
        const bp = basePoints[vi];
        const e = Math.hypot(p.x - bp.x, p.y - bp.y);
        if (e > maxLineErr) maxLineErr = e;
        p.x = bp.x; p.y = bp.y;
      } else {
        const line = lines[0];
        const t = (p.x - line.p.x) * line.dx + (p.y - line.p.y) * line.dy;
        const px = line.p.x + line.dx * t;
        const py = line.p.y + line.dy * t;
        const e = Math.hypot(p.x - px, p.y - py);
        if (e > maxLineErr) maxLineErr = e;
        p.x = px; p.y = py;
      }
    });
    return maxLineErr;
  };

  for (let it = 0; it < 120; it++) {
    let maxErr = 0;
    for (let i = 0; i < allConstraints.length; i++) {
      const c = allConstraints[i];
      const e = projectDistance(pts, c.u, c.v, c.len, weightOf(c.u), weightOf(c.v));
      if (e > maxErr) maxErr = e;
    }
    const lineErr = projectLines();
    if (lineErr > maxErr) maxErr = lineErr;
    if (maxErr < 1e-9) break;
  }

  return pts;
}

