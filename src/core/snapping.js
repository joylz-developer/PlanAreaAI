import { GEO } from '../geometry/core.js';
import { state } from '../state.js';
import { parseUnitToMeters } from '../utils/format.js';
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
