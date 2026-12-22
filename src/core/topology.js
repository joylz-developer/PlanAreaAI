import { clearExtraMeasuresOnGeometryChange, pushHistory } from './history.js';
import { recalcAndRender } from './model.js';
import { state } from '../state.js';
import { closeWallPopover } from '../ui/popovers.js';
import { edgePairKey, remapSegKey, vertexLabel } from '../utils/math.js';
import { showToast } from '../utils/ui.js';

// ==================== УДАЛЕНИЕ, РАЗБИЕНИЕ И РАСТВОРЕНИЕ ТОЧЕК ====================
export function removeEdgeAt(edgeIdx) {
  if (edgeIdx < 0 || edgeIdx >= state.edges.length) return;
  const [u, v] = state.edges[edgeIdx];
  state.lockedEdges.delete(edgePairKey(u, v));
  state.edges.splice(edgeIdx, 1);
  state.closureMeta = null;
  clearExtraMeasuresOnGeometryChange();
  state.lockedSectionIdx = -1;
  state.hoverSectionIdx = -1;
  state.selectedEdges.delete(edgeIdx);
}

export function splitEdgeAt(edgeIdx, pt) {
  if (edgeIdx < 0 || edgeIdx >= state.edges.length) return -1;
  const [u, v] = state.edges[edgeIdx];
  const newIdx = state.points.length;
  state.points.push({ x: pt.x, y: pt.y });
  state.lockedEdges.delete(edgePairKey(u, v));
  state.edges.splice(edgeIdx, 1, [u, newIdx], [newIdx, v]);
  state.closureMeta = null;
  clearExtraMeasuresOnGeometryChange();
  return newIdx;
}

export function dissolveVertex(vIdx) {
  if (!state.points[vIdx]) return false;
  const inc = [];
  state.edges.forEach(([u, v], idx) => {
    if (u === vIdx) inc.push({ idx, other: v });
    else if (v === vIdx) inc.push({ idx, other: u });
  });
  if (inc.length !== 2) {
    showToast('Растворить можно точку, лежащую ровно между 2 линиями');
    return false;
  }
  const n1 = inc[0].other, n2 = inc[1].other;
  if (n1 === n2) return false;
  const oldToNew = [];
  const newPoints = [];
  state.points.forEach((p, i) => {
    if (i === vIdx) oldToNew.push(-1);
    else { oldToNew.push(newPoints.length); newPoints.push(p); }
  });

  const nextEdges = [];
  state.edges.forEach(([u, v], idx) => {
    if (idx === inc[0].idx || idx === inc[1].idx) return;
    const nu = oldToNew[u], nv = oldToNew[v];
    if (nu >= 0 && nv >= 0 && nu !== nv) nextEdges.push([nu, nv]);
  });
  const nn1 = oldToNew[n1], nn2 = oldToNew[n2];
  if (!nextEdges.some(([a, b]) => edgePairKey(a, b) === edgePairKey(nn1, nn2))) {
    nextEdges.push([nn1, nn2]);
  }

  remapAllMeta(oldToNew);
  state.points = newPoints;
  state.edges = nextEdges;
  state.selectedVertices.clear();
  state.selectedEdges.clear();
  state.activeVertexIdx = -1;
  state.connectStartIdx = -1;
  state.closureMeta = null;
  const cleared = clearExtraMeasuresOnGeometryChange();
  pushHistory();
  recalcAndRender();
  showToast(cleared
    ? `⇄ Точка ${vertexLabel(vIdx)} растворена (доп. замеры сброшены)`
    : `⇄ Точка ${vertexLabel(vIdx)} растворена — линии объединены`);
  return true;
}

export function mergeVertices(fromIdx, intoIdx) {
  if (fromIdx === intoIdx) return false;
  if (!state.points[fromIdx] || !state.points[intoIdx]) return false;

  const fromLabel = vertexLabel(fromIdx);
  const intoLabel = vertexLabel(intoIdx);
  const prevLoops = (state.computed && Array.isArray(state.computed.loops)) ? state.computed.loops.length : 0;

  const oldToNew = [];
  const newPoints = [];
  state.points.forEach((p, i) => {
    if (i === fromIdx) {
      oldToNew.push(-1);
    } else {
      oldToNew.push(newPoints.length);
      newPoints.push(p);
    }
  });
  const newInto = oldToNew[intoIdx];
  oldToNew[fromIdx] = newInto;

  const seenEdges = new Set();
  const nextEdges = [];
  state.edges.forEach(([u, v]) => {
    const nu = oldToNew[u], nv = oldToNew[v];
    if (nu < 0 || nv < 0 || nu === nv) return;
    const k = edgePairKey(nu, nv);
    if (seenEdges.has(k)) return;
    seenEdges.add(k);
    nextEdges.push([nu, nv]);
  });

  remapAllMeta(oldToNew);
  state.points = newPoints;
  state.edges = nextEdges;
  state.selectedVertices.clear();
  state.selectedEdges.clear();
  state.activeVertexIdx = -1;
  state.connectStartIdx = -1;
  state.mergeTargetIdx = -1;
  state.closureMeta = null;
  const cleared = clearExtraMeasuresOnGeometryChange();
  pushHistory();
  recalcAndRender();

  const nextLoops = (state.computed && Array.isArray(state.computed.loops)) ? state.computed.loops.length : 0;
  const closedNote = nextLoops > prevLoops ? ' — контур замкнут' : '';
  const clearNote = cleared ? ' (доп. замеры сброшены)' : '';
  showToast(`🔗 Точка ${fromLabel} соединена с ${intoLabel}${closedNote}${clearNote}`);
  return true;
}

export function remapAllMeta(oldToNew) {
  const nLockE = new Set();
  state.lockedEdges.forEach(k => {
    const [a, b] = k.split('_').map(Number);
    const na = oldToNew[a], nb = oldToNew[b];
    if (na >= 0 && nb >= 0 && na !== nb) nLockE.add(edgePairKey(na, nb));
  });
  state.lockedEdges = nLockE;

  const nLockA = new Set();
  state.lockedAngles.forEach(a => { const na = oldToNew[a]; if (na >= 0) nLockA.add(na); });
  state.lockedAngles = nLockA;

  const nLockV = new Set();
  state.lockedVertices.forEach(v => { const nv = oldToNew[v]; if (nv >= 0) nLockV.add(nv); });
  state.lockedVertices = nLockV;

  const nFict = {};
  Object.entries(state.fictEdges).forEach(([k, val]) => {
    const [a, b] = k.split('_').map(Number);
    const na = oldToNew[a], nb = oldToNew[b];
    if (na >= 0 && nb >= 0 && na !== nb) nFict[edgePairKey(na, nb)] = val;
  });
  state.fictEdges = nFict;

  const nMB = {};
  Object.entries(state.manualBases).forEach(([k, val]) => {
    const nk = remapSegKey(k, oldToNew);
    if (nk) nMB[nk] = val;
  });
  state.manualBases = nMB;

  const remapRef = (ref) => {
    if (!ref) return null;
    if (ref.kind === 'vertex') {
      const nv = oldToNew[ref.vIdx];
      return (nv !== undefined && nv >= 0) ? { ...ref, vIdx: nv } : null;
    }
    if (ref.kind === 'edge' || ref.kind === 'base') {
      const nu = oldToNew[ref.u], nv = oldToNew[ref.v];
      if (nu === undefined || nv === undefined || nu < 0 || nv < 0 || nu === nv) return null;
      return { ...ref, u: nu, v: nv };
    }
    return ref;
  };
  state.customMeasures = (state.customMeasures || [])
    .map(cm => {
      const r1 = remapRef(cm.ref1), r2 = remapRef(cm.ref2);
      if (!r1 || !r2) return null;
      return { ...cm, ref1: r1, ref2: r2 };
    })
    .filter(Boolean);

  const nLDM = {};
  Object.entries(state.loopDecompModes).forEach(([id, mode]) => {
    const parts = id.split('-').map(Number);
    const mapped = parts.map(p => oldToNew[p]);
    if (mapped.every(v => v >= 0)) {
      const minI = mapped.indexOf(Math.min(...mapped));
      const rot = [...mapped.slice(minI), ...mapped.slice(0, minI)].join('-');
      nLDM[rot] = mode;
    }
  });
  state.loopDecompModes = nLDM;

  const nLHO = {};
  Object.entries(state.loopHoleOverrides).forEach(([id, ov]) => {
    const parts = id.split('-').map(Number);
    const mapped = parts.map(p => oldToNew[p]);
    if (mapped.every(v => v >= 0)) {
      const minI = mapped.indexOf(Math.min(...mapped));
      const rot = [...mapped.slice(minI), ...mapped.slice(0, minI)].join('-');
      nLHO[rot] = ov;
    }
  });
  state.loopHoleOverrides = nLHO;

  state.trackedVertices = state.trackedVertices.map(v => oldToNew[v]).filter(v => v >= 0);
}

export function deleteVertex(vIdx) {
  if (!state.points[vIdx]) return;
  const oldToNew = [];
  const newPoints = [];
  state.points.forEach((p, i) => {
    if (i === vIdx) oldToNew.push(-1);
    else { oldToNew.push(newPoints.length); newPoints.push(p); }
  });
  const nextEdges = [];
  state.edges.forEach(([u, v]) => {
    const nu = oldToNew[u], nv = oldToNew[v];
    if (nu >= 0 && nv >= 0 && nu !== nv) nextEdges.push([nu, nv]);
  });
  remapAllMeta(oldToNew);
  state.points = newPoints;
  state.edges = nextEdges;
  state.selectedVertices.clear();
  state.selectedEdges.clear();
  state.activeVertexIdx = -1;
  state.connectStartIdx = -1;
  state.closureMeta = null;
  const cleared = clearExtraMeasuresOnGeometryChange();
  pushHistory();
  recalcAndRender();
  showToast(cleared
    ? `Точка ${vertexLabel(vIdx)} удалена (доп. замеры сброшены)`
    : `Точка ${vertexLabel(vIdx)} удалена`);
}

export function deleteSelected() {
  if (state.selectedVertices.size === 0 && state.selectedEdges.size === 0) return;
  // Сначала удаляем выделенные рёбра
  const keptEdges = state.edges.filter((_, idx) => !state.selectedEdges.has(idx));
  // Затем удаляем выделенные точки
  const oldToNew = [];
  const newPoints = [];
  state.points.forEach((p, i) => {
    if (state.selectedVertices.has(i)) oldToNew.push(-1);
    else { oldToNew.push(newPoints.length); newPoints.push(p); }
  });
  const nextEdges = [];
  keptEdges.forEach(([u, v]) => {
    const nu = oldToNew[u], nv = oldToNew[v];
    if (nu >= 0 && nv >= 0 && nu !== nv) nextEdges.push([nu, nv]);
  });
  remapAllMeta(oldToNew);
  state.points = newPoints;
  state.edges = nextEdges;
  state.selectedVertices.clear();
  state.selectedEdges.clear();
  state.activeVertexIdx = -1;
  state.connectStartIdx = -1;
  state.closureMeta = null;
  const cleared = clearExtraMeasuresOnGeometryChange();
  closeWallPopover();
  pushHistory();
  recalcAndRender();
  showToast(cleared
    ? 'Выделенные элементы удалены (доп. замеры сброшены)'
    : 'Выделенные элементы удалены');
}
