import { GEO } from '../geometry/core.js';
import { state } from '../state.js';
import { parseUnitToMeters, worldToScreen } from '../utils/format.js';
import { vertexLabel } from '../utils/math.js';
import { getConnectedComponent, getEdgeDegree, isPointInsideAnyOuterRoom } from '../utils/svg.js';

// ==================== АВТОКАД ОТСЛЕЖИВАНИЕ И ПЕРПЕНДИКУЛЯР ⊥ ====================
export function getDraftTargetPoint(rawWorld) {
  const info = { pt: { x: rawWorld.x, y: rawWorld.y }, snapLabel: '', guides: [], perpInfo: null, closeToIdx: -1, isInsideCutout: false };
  const activeIdx = state.activeVertexIdx;
  const activePt = activeIdx >= 0 ? state.points[activeIdx] : null;
  const snapTolWorld = 13 / state.view.zoom;

  // 1) Привязка к существующим вершинам (в т.ч. замыкание)
  for (let i = 0; i < state.points.length; i++) {
    if (i === activeIdx) continue;
    const p = state.points[i];
    if (Math.hypot(p.x - rawWorld.x, p.y - rawWorld.y) <= snapTolWorld) {
      info.pt = { x: p.x, y: p.y };
      info.closeToIdx = i;
      if (activeIdx >= 0) {
        // Проверяем, замыкает ли этот отрезок существующий контур
        const comp = getConnectedComponent(activeIdx);
        if (comp.has(i) && getEdgeDegree(i) === 1 && getEdgeDegree(activeIdx) === 1) {
          info.isInsideCutout = isPointInsideAnyOuterRoom(activePt) || isPointInsideAnyOuterRoom(p);
          info.snapLabel = info.isInsideCutout ? '− замкнуть вырез' : `замкнуть (${vertexLabel(i)})`;
        } else {
          info.snapLabel = vertexLabel(i);
        }
      }
      return info;
    }
  }

  // 2) Проверяем перпендикуляр ⊥ и отслеживание (если включено Отсл./⊥)
  if (state.snapTrack) {
    let bestPerp = null;
    if (activePt) {
      state.edges.forEach(([u, v], eIdx) => {
        if (u === activeIdx || v === activeIdx) return;
        const a = state.points[u], b = state.points[v];
        const pr = GEO.projectOntoLine(activePt, a, b);
        if (pr.t > 0.015 && pr.t < 0.985 && pr.dist > 0.01) {
          const dMouse = Math.hypot(rawWorld.x - pr.x, rawWorld.y - pr.y);
          if (dMouse <= snapTolWorld * 1.6 && (!bestPerp || dMouse < bestPerp.dMouse)) {
            bestPerp = { x: pr.x, y: pr.y, t: pr.t, eIdx, u, v, dMouse };
          }
        }
      });
    }
    if (bestPerp) {
      info.pt = { x: bestPerp.x, y: bestPerp.y };
      info.perpInfo = bestPerp;
      info.snapLabel = `⊥ (к ${vertexLabel(bestPerp.u)}–${vertexLabel(bestPerp.v)})`;
      return info;
    }

    // Отслеживание по X/Y от запомненных точек (зелёный пунктир) и продлениям стен (голубой пунктир)
    const trackTol = 10 / state.view.zoom;
    let snapX = null, snapY = null;
    const hitLines = [];

    const candidates = state.trackedVertices.slice(-4).filter(idx => idx !== activeIdx && state.points[idx]);
    if (activeIdx >= 0 && !candidates.includes(activeIdx)) candidates.push(activeIdx);

    for (const tIdx of candidates) {
      const tp = state.points[tIdx];
      if (Math.abs(rawWorld.x - tp.x) <= trackTol && snapX === null) {
        snapX = tp.x;
        info.guides.push({ kind: 'ortho', p1: tp, p2: { x: tp.x, y: rawWorld.y } });
        hitLines.push({ p: tp, d: { x: 0, y: 1 } });
      }
      if (Math.abs(rawWorld.y - tp.y) <= trackTol && snapY === null) {
        snapY = tp.y;
        info.guides.push({ kind: 'ortho', p1: tp, p2: { x: rawWorld.x, y: tp.y } });
        hitLines.push({ p: tp, d: { x: 1, y: 0 } });
      }
      // Продление вдоль смежных стен
      state.edges.forEach(([u, v]) => {
        if (u !== tIdx && v !== tIdx) return;
        const other = state.points[u === tIdx ? v : u];
        const dx = tp.x - other.x, dy = tp.y - other.y;
        const len = Math.hypot(dx, dy);
        if (len < 1e-5) return;
        const ux = dx / len, uy = dy / len;
        // Исключаем чисто горизонтальные/вертикальные, уже добавленные выше
        if (Math.abs(ux) < 0.01 || Math.abs(uy) < 0.01) return;
        const pr = GEO.projectOntoLine(rawWorld, other, tp);
        if (pr.dist <= trackTol) {
          info.guides.push({ kind: 'ext', p1: tp, p2: { x: pr.x, y: pr.y } });
          hitLines.push({ p: tp, d: { x: ux, y: uy } });
        }
      });
    }

    // Пересечение двух направляющих
    if (hitLines.length >= 2) {
      const ix = GEO.lineIntersect2D(hitLines[0].p, hitLines[0].d, hitLines[1].p, hitLines[1].d);
      if (ix && Math.hypot(ix.x - rawWorld.x, ix.y - rawWorld.y) <= trackTol * 2.2) {
        info.pt = { x: ix.x, y: ix.y };
        info.guides.forEach(g => { g.p2 = { x: ix.x, y: ix.y }; });
        info.snapLabel = '× пересечение';
        return info;
      }
    }
    if (snapX !== null) info.pt.x = snapX;
    if (snapY !== null) info.pt.y = snapY;
    if (info.guides.length > 0) {
      info.guides.forEach(g => {
        if (g.kind === 'ortho') {
          if (Math.abs(g.p1.x - info.pt.x) < 1e-6) g.p2 = { x: info.pt.x, y: info.pt.y };
          if (Math.abs(g.p1.y - info.pt.y) < 1e-6) g.p2 = { x: info.pt.x, y: info.pt.y };
        }
      });
    }
  }

  // 3) Орто (0°/45°/90°) относительно активной точки
  if (activePt && state.snapOrtho && info.guides.length === 0) {
    const dx = info.pt.x - activePt.x, dy = info.pt.y - activePt.y;
    const len = Math.hypot(dx, dy);
    if (len > 1e-5) {
      const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
      const snapAng = Math.round(ang / 45) * 45;
      if (Math.abs(ang - snapAng) <= 8) {
        const rad = (snapAng * Math.PI) / 180;
        info.pt = { x: activePt.x + len * Math.cos(rad), y: activePt.y + len * Math.sin(rad) };
      }
    }
  }

  // 4) Привязка к сетке
  if (state.snapGrid && info.guides.length === 0) {
    const gs = state.gridStep;
    info.pt.x = Math.round(info.pt.x / gs) * gs;
    info.pt.y = Math.round(info.pt.y / gs) * gs;
  }

  // 5) Если пользователь ввёл длину с клавиатуры — фиксируем точную длину вдоль направления!
  if (activePt && state.draftLenStr.trim() !== '') {
    const typedM = parseUnitToMeters(state.draftLenStr);
    if (Number.isFinite(typedM) && typedM > 0.0005) {
      const dx = info.pt.x - activePt.x, dy = info.pt.y - activePt.y;
      const len = Math.hypot(dx, dy);
      if (len > 1e-5) {
        info.pt = { x: activePt.x + (dx / len) * typedM, y: activePt.y + (dy / len) * typedM };
        info.typedLen = typedM;
      }
    }
  }

  if (activePt) {
    info.isInsideCutout = isPointInsideAnyOuterRoom(activePt) || isPointInsideAnyOuterRoom(info.pt);
  } else {
    info.isInsideCutout = isPointInsideAnyOuterRoom(info.pt);
  }
  return info;
}

// Восстанавливает актуальные мировые координаты привязки дополнительного замера при правке чертежа
export function resolveMeasurePoint(ref, fallbackPt) {
  if (!ref) return fallbackPt ? { x: fallbackPt.x, y: fallbackPt.y } : { x: 0, y: 0 };
  if (ref.kind === 'vertex' && state.points[ref.vIdx]) {
    return { x: state.points[ref.vIdx].x, y: state.points[ref.vIdx].y };
  }
  if (ref.kind === 'edge' && state.points[ref.u] && state.points[ref.v]) {
    const a = state.points[ref.u], b = state.points[ref.v];
    const t = Math.max(0, Math.min(1, ref.t));
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  }
  if (ref.kind === 'base' && state.points[ref.u] && state.points[ref.v]) {
    const a = state.points[ref.u], b = state.points[ref.v];
    const t = Math.max(0, Math.min(1, ref.t));
    return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  }
  return fallbackPt ? { x: fallbackPt.x, y: fallbackPt.y } : { x: 0, y: 0 };
}

// Интеллектуальная привязка инструмента «Замер»:
// 1) вершины A, B... -> 2) виртуальные точки T₁ -> 3) перпендикуляр ⊥ к линии -> 4) середина стены -> 5) точка на стене / основании
export function getMeasureSnapPoint(localScreen, rawWorld, anchorSnap = null) {
  const distPx = (wx, wy) => {
    const sp = worldToScreen(wx, wy);
    return Math.hypot(sp.x - localScreen.x, sp.y - localScreen.y);
  };

  // 1) Существующие вершины чертежа
  let bestV = null, bestVD = 16;
  for (let i = 0; i < state.points.length; i++) {
    const p = state.points[i];
    const d = distPx(p.x, p.y);
    if (d <= bestVD) {
      bestVD = d;
      bestV = {
        x: p.x, y: p.y, vIdx: i, kind: 'vertex', perp: false,
        label: vertexLabel(i), snapLabel: `Точка ${vertexLabel(i)}`,
        ref: { kind: 'vertex', vIdx: i },
      };
    }
  }
  if (bestV) return bestV;

  // 2) Виртуальные точки разбиения T₁, T₂...
  let bestVP = null, bestVPD = 15;
  (state.computed.virtPoints || []).forEach(vp => {
    const d = distPx(vp.x, vp.y);
    if (d <= bestVPD) {
      bestVPD = d;
      bestVP = {
        x: vp.x, y: vp.y, vIdx: -1, vp, kind: 'virt', perp: false,
        label: vp.label, snapLabel: `Точка ${vp.label}`,
        ref: { kind: 'virt', x: vp.x, y: vp.y },
      };
    }
  });
  if (bestVP) return bestVP;

  // 3) Перпендикуляр ⊥ к любой готовой стене (если выбрана стартовая точка)
  if (anchorSnap) {
    let bestPerp = null, bestPerpD = 18;
    state.edges.forEach(([u, v], eIdx) => {
      if (anchorSnap.vIdx >= 0 && (u === anchorSnap.vIdx || v === anchorSnap.vIdx)) return;
      const a = state.points[u], b = state.points[v];
      const pr = GEO.projectOntoLine(anchorSnap, a, b);
      if (pr.t < 0.005 || pr.t > 0.995) return;
      if (Math.hypot(pr.x - anchorSnap.x, pr.y - anchorSnap.y) < 0.02) return;
      const d = distPx(pr.x, pr.y);
      if (d <= bestPerpD) {
        bestPerpD = d;
        const wLbl = `${vertexLabel(Math.min(u, v))}${vertexLabel(Math.max(u, v))}`;
        bestPerp = {
          x: pr.x, y: pr.y, vIdx: -1, edgeIdx: eIdx, u, v, t: pr.t, kind: 'perp', perp: true,
          wallP0: a, wallP1: b,
          label: `⊥${wLbl}`, snapLabel: `⊥ на ${wLbl}`,
          ref: { kind: 'edge', u, v, t: pr.t },
        };
      }
    });
    // Также проверяем ⊥ к внутренним основаниям (например, DG)
    (state.computed.sections || []).forEach(sec => {
      const mb = sec.manualBaseInfo;
      if (!mb) return;
      const pr = GEO.projectOntoLine(anchorSnap, mb.p1, mb.p2);
      if (pr.t < 0.005 || pr.t > 0.995) return;
      if (Math.hypot(pr.x - anchorSnap.x, pr.y - anchorSnap.y) < 0.02) return;
      const d = distPx(pr.x, pr.y);
      if (d <= bestPerpD) {
        bestPerpD = d;
        const m = /^pair_(\d+)_(\d+)$/.exec(mb.key);
        let ref = { kind: 'virt', x: pr.x, y: pr.y };
        if (m) {
          const u = Number(m[1]), v = Number(m[2]);
          if (state.points[u] && state.points[v]) {
            const refT = Math.max(0, Math.min(1, GEO.projectOntoLine({ x: pr.x, y: pr.y }, state.points[u], state.points[v]).t));
            ref = { kind: 'base', u, v, t: refT };
          }
        }
        bestPerp = {
          x: pr.x, y: pr.y, vIdx: -1, baseKey: mb.key, t: pr.t, kind: 'perp', perp: true,
          wallP0: mb.p1, wallP1: mb.p2,
          label: `⊥${mb.baseName}`, snapLabel: `⊥ на ${mb.baseName}`,
          ref,
        };
      }
    });
    if (bestPerp) return bestPerp;
  }

  // 4) Середина существующей стены
  let bestMid = null, bestMidD = 14;
  state.edges.forEach(([u, v], eIdx) => {
    const a = state.points[u], b = state.points[v];
    const mx = 0.5 * (a.x + b.x), my = 0.5 * (a.y + b.y);
    const d = distPx(mx, my);
    if (d <= bestMidD) {
      bestMidD = d;
      const wLbl = `${vertexLabel(Math.min(u, v))}${vertexLabel(Math.max(u, v))}`;
      bestMid = {
        x: mx, y: my, vIdx: -1, edgeIdx: eIdx, u, v, t: 0.5, kind: 'mid', perp: false,
        wallP0: a, wallP1: b,
        label: `сер.${wLbl}`, snapLabel: `Середина ${wLbl}`,
        ref: { kind: 'edge', u, v, t: 0.5 },
      };
    }
  });
  if (bestMid) return bestMid;

  // 5) Любая точка вдоль существующей стены
  let bestEdge = null, bestEdgeD = 16;
  state.edges.forEach(([u, v], eIdx) => {
    const a = state.points[u], b = state.points[v];
    const pr = GEO.projectOntoLine(rawWorld, a, b);
    const tc = Math.max(0, Math.min(1, pr.t));
    const px = a.x + (b.x - a.x) * tc, py = a.y + (b.y - a.y) * tc;
    const d = distPx(px, py);
    if (d <= bestEdgeD) {
      bestEdgeD = d;
      const wLbl = `${vertexLabel(Math.min(u, v))}${vertexLabel(Math.max(u, v))}`;
      bestEdge = {
        x: px, y: py, vIdx: -1, edgeIdx: eIdx, u, v, t: tc, kind: 'edge', perp: false,
        wallP0: a, wallP1: b,
        label: `на ${wLbl}`, snapLabel: `Линия ${wLbl}`,
        ref: { kind: 'edge', u, v, t: tc },
      };
    }
  });
  if (bestEdge) return bestEdge;

  // 6) Точка вдоль внутреннего основания (например, DG)
  let bestBase = null, bestBaseD = 14;
  (state.computed.sections || []).forEach(sec => {
    const mb = sec.manualBaseInfo;
    if (!mb) return;
    const pr = GEO.projectOntoLine(rawWorld, mb.p1, mb.p2);
    const tc = Math.max(0.02, Math.min(0.98, pr.t));
    const px = mb.p1.x + (mb.p2.x - mb.p1.x) * tc, py = mb.p1.y + (mb.p2.y - mb.p1.y) * tc;
    const d = distPx(px, py);
    if (d <= bestBaseD) {
      bestBaseD = d;
      const m = /^pair_(\d+)_(\d+)$/.exec(mb.key);
      let ref = { kind: 'virt', x: px, y: py };
      if (m) {
        const u = Number(m[1]), v = Number(m[2]);
        if (state.points[u] && state.points[v]) {
          const refT = Math.max(0, Math.min(1, GEO.projectOntoLine({ x: px, y: py }, state.points[u], state.points[v]).t));
          ref = { kind: 'base', u, v, t: refT };
        }
      }
      bestBase = {
        x: px, y: py, vIdx: -1, baseKey: mb.key, t: tc, kind: 'base', perp: false,
        wallP0: mb.p1, wallP1: mb.p2,
        label: `на ${mb.baseName}`, snapLabel: `Линия ${mb.baseName}`,
        ref,
      };
    }
  });
  return bestBase;
}
