import { GEO } from '../geometry/core.js';
import { resolveMeasurePoint } from './snapping.js';
import { renderSidebar } from '../render/sidebar.js';
import { renderAll } from '../render/svgRenderer.js';
import { state } from '../state.js';
import { syncToolbarUI } from '../ui/sync.js';
import { getEffectiveEdgeLength } from '../utils/locks.js';
import { edgePairKey } from '../utils/math.js';

// ==================== ВЫЧИСЛЕНИЕ ВСЕЙ МОДЕЛИ ====================
export function computeModel(mbOverride = null, cmOverride = null) {
  const mbLookup = mbOverride || state.manualBases;
  const cmRaw = cmOverride || state.customMeasures || [];
  const resolvedCustom = cmRaw
    .filter(cm => cm && Number.isFinite(cm.len) && cm.len > 0.001)
    .map(cm => ({
      ...cm,
      p1: resolveMeasurePoint(cm.ref1, cm.p1),
      p2: resolveMeasurePoint(cm.ref2, cm.p2),
    }));
  const loopsRaw = GEO.findClosedLoops(state.points, state.edges);
  const selfHits = GEO.findEdgeSelfIntersections(state.points, state.edges);

  const loops = [];
  const sections = [];
  const requiredSegs = [];
  const virtPoints = [];
  let grossArea = 0;
  let holesArea = 0;
  let perim = 0;

  // Периметр: сумма длин внешних (не вырезных) стен или всех линий если фигур нет
  if (loopsRaw.length > 0) {
    const outerEdgeKeys = new Set();
    loopsRaw.forEach((loop, li) => {
      const ov = state.loopHoleOverrides[loop.id];
      const effectiveHole = ov !== undefined ? ov : loop.isHole;
      const lMode = state.loopDecompModes[loop.id] || state.decompMode;
      const decompPts = GEO.stripCollinear(loop.pts, mbLookup);
      const polyCtx = GEO.buildPolyContext(decompPts);
      const rawSecs = GEO.decompose(decompPts, lMode, mbLookup);
      const segCtx = (lMode !== 'trapezoids') ? GEO.computeLoopRequiredSegments(rawSecs, polyCtx, mbLookup, decompPts) : { segMap: new Map(), virtPoints: [] };

      segCtx.virtPoints.forEach(vp => virtPoints.push(vp));
      segCtx.segMap.forEach(si => requiredSegs.push({ ...si, loopIdx: li, loopId: loop.id }));

      const enrichedSecs = rawSecs.map(rs => {
        const en = GEO.enrichSectionWithInputs(rs, polyCtx, lMode, segCtx, mbLookup, resolvedCustom);
        const sign = effectiveHole ? -1 : 1;
        let dispSigned = en.displayArea;
        if (en.type === 'gauss') {
          dispSigned = en.signedArea * sign;
          en.formulaSym = en.formulaSym.replace(/([+−])/g, m => effectiveHole ? (m === '+' ? '−' : '+') : m);
          if (effectiveHole) {
            en.name = en.signedArea >= 0 ? `Вычет: ${en.name.toLowerCase()}` : en.name.replace(/^Вычет:\s*/i, '+ ');
            en.formulaSub = `S = ${en.signedArea >= 0 ? '−' : '+'}${GEO.fmtDisp(Math.abs(en.signedArea), 3)} м²`;
            en.copyExpr = en.copyExpr.startsWith('-') ? en.copyExpr.slice(1) : `-(${en.copyExpr})`;
          }
        } else {
          dispSigned = Math.abs(en.area) * sign;
          if (effectiveHole) {
            en.name = `Вырез: ${en.name}`;
            en.formulaSym = `S = −(${en.formulaSym.replace(/^S\s*=\s*/, '')})`;
            en.formulaSub = `S = −(${en.formulaSub.replace(/^S\s*=\s*/, '').replace(/\s*=\s*[^=]+$/, '')}) = −${GEO.fmtDisp(Math.abs(en.area), 3)} м²`;
            en.copyExpr = `-(${en.copyExpr})`;
          }
        }
        return { ...en, loopIdx: li, loopId: loop.id, effectiveHole, signedContrib: dispSigned };
      });

      const loopArea = enrichedSecs.reduce((s, x) => s + x.signedContrib, 0);
      if (effectiveHole) holesArea += Math.abs(loopArea);
      else grossArea += Math.abs(loopArea);

      const startIdx = sections.length;
      enrichedSecs.forEach(es => sections.push(es));

      if (!effectiveHole) {
        for (let i = 0; i < loop.indices.length; i++) {
          const u = loop.indices[i], v = loop.indices[(i + 1) % loop.indices.length];
          outerEdgeKeys.add(edgePairKey(u, v));
        }
      }

      loops.push({
        ...loop,
        effectiveHole,
        decompMode: lMode,
        displayArea: loopArea,
        absArea: Math.abs(loopArea),
        secStart: startIdx,
        secCount: enrichedSecs.length,
        angles: GEO.interiorAngles(loop.pts),
      });
    });

    outerEdgeKeys.forEach(k => {
      const [u, v] = k.split('_').map(Number);
      if (state.points[u] && state.points[v]) {
        perim += getEffectiveEdgeLength(u, v, GEO.dist(state.points[u], state.points[v]));
      }
    });
  } else {
    state.edges.forEach(([u, v]) => {
      perim += getEffectiveEdgeLength(u, v, GEO.dist(state.points[u], state.points[v]));
    });
  }

  const totalArea = grossArea - holesArea;
  return { loops, sections, requiredSegs, virtPoints, totalArea, grossArea, holesArea, perim, selfHits };
}


// ==================== ПЕРЕСЧЁТ И ПРИВЯЗКА СОБЫТИЙ ====================
export function recalcAndRender() {
  state.computed = computeModel();
  renderAll();
  renderSidebar();
  syncToolbarUI();
}
