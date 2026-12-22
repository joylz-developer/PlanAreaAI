import { HOLE_COLOR, SECTION_PALETTE } from '../constants.js';
import { getDraftTargetPoint, resolveMeasurePoint } from '../core/snapping.js';
import { el } from '../dom.js';
import { GEO } from '../geometry/core.js';
import { syncFictCardSelection } from './sidebar.js';
import { hideSectionTooltip, positionSectionTooltip, showSectionTooltip } from './tooltip.js';
import { state } from '../state.js';
import { openBasePopover, openWallPopover } from '../ui/popovers.js';
import { computeConstrainedTransformPoints, updateLiveLengthBar, updateSelectionBars } from '../ui/sync.js';
import { fmtAngle, fmtLen, getLocalScreen, getSvgSize, screenToWorld, worldToScreen } from '../utils/format.js';
import { getEffectiveEdgeLength, isAngleLocked, isEdgeFictActive, isEdgeLocked, isVertexLocked, toggleAngleLock } from '../utils/locks.js';
import { edgePairKey, vertexLabel } from '../utils/math.js';
import { appendPillLabel, getEdgeDegree, svgEl } from '../utils/svg.js';

// ==================== ОТРИСОВКА SVG ====================
export function renderGrid() {
  el.layerGrid.innerHTML = '';
  const { w, h } = getSvgSize();
  const dark = state.theme === 'dark';
  const gs = state.gridStep;
  // Выбираем комфортный визуальный шаг, чтобы линии не сливались в кашу при любом зуме
  let minor = gs;
  while (minor * state.view.zoom < 10) minor *= 5;
  while (minor * state.view.zoom > 180) minor /= 2;
  const major = minor * 5;

  const x0 = screenToWorld(0, h).x, x1 = screenToWorld(w, 0).x;
  const y0 = screenToWorld(0, h).y, y1 = screenToWorld(w, 0).y;
  const minorColor = dark ? 'rgba(51, 65, 85, 0.35)' : 'rgba(203, 213, 225, 0.55)';
  const majorColor = dark ? 'rgba(71, 85, 105, 0.55)' : 'rgba(148, 163, 184, 0.55)';
  const axisColor = dark ? 'rgba(56, 189, 248, 0.35)' : 'rgba(2, 132, 199, 0.3)';

  const frag = document.createDocumentFragment();
  const drawSet = (step, color, sw) => {
    if ((x1 - x0) / step > 220 || (y1 - y0) / step > 220) return;
    const xs = Math.floor(x0 / step) * step;
    const ys = Math.floor(y0 / step) * step;
    let pathD = '';
    for (let x = xs; x <= x1; x += step) {
      const sx = worldToScreen(x, 0).x;
      pathD += `M${sx.toFixed(1)},0V${h}`;
    }
    for (let y = ys; y <= y1; y += step) {
      const sy = worldToScreen(0, y).y;
      pathD += `M0,${sy.toFixed(1)}H${w}`;
    }
    if (pathD) frag.appendChild(svgEl('path', { d: pathD, stroke: color, 'stroke-width': sw, fill: 'none' }));
  };
  drawSet(minor, minorColor, 0.8);
  drawSet(major, majorColor, 1.1);

  const ox = worldToScreen(0, 0).x, oy = worldToScreen(0, 0).y;
  if (ox >= 0 && ox <= w) frag.appendChild(svgEl('line', { x1: ox, y1: 0, x2: ox, y2: h, stroke: axisColor, 'stroke-width': 1.2 }));
  if (oy >= 0 && oy <= h) frag.appendChild(svgEl('line', { x1: 0, y1: oy, x2: w, y2: oy, stroke: axisColor, 'stroke-width': 1.2 }));
  el.layerGrid.appendChild(frag);
}

export function renderSections() {
  el.layerSections.innerHTML = '';
  el.layerSectionLabels.innerHTML = '';
  const dark = state.theme === 'dark';
  const disablePtr = state.mode === 'trim' || state.mode === 'draw' || state.mode === 'points' || state.mode === 'connect' || state.mode === 'measure';
  const placedLabels = [];

  state.computed.sections.forEach((sec, idx) => {
    const pal = sec.effectiveHole ? HOLE_COLOR : SECTION_PALETTE[idx % SECTION_PALETTE.length];
    const ptsStr = sec.pts.map(p => { const s = worldToScreen(p.x, p.y); return `${s.x.toFixed(1)},${s.y.toFixed(1)}`; }).join(' ');
    const isActive = idx === state.hoverSectionIdx || idx === state.lockedSectionIdx;

    const baseFill = sec.effectiveHole
      ? `url(#${dark ? 'holeHatchDark' : 'holeHatchLight'})`
      : (dark ? pal.fillD : pal.fillL);
    const strokeCol = dark ? pal.dark : pal.light;

    const poly = svgEl('polygon', {
      points: ptsStr,
      fill: baseFill,
      'fill-opacity': isActive ? '1' : (sec.type === 'gauss' ? '0.68' : '0.88'),
      stroke: strokeCol,
      'stroke-width': isActive ? 2.4 : (sec.type === 'gauss' ? 1.1 : 1.3),
      'stroke-dasharray': sec.type === 'gauss' && !isActive ? '4 3' : 'none',
      class: 'section-poly',
      'data-sec-idx': idx,
      style: disablePtr ? 'pointer-events:none;' : 'cursor:pointer;',
    });
    if (!disablePtr) {
      poly.addEventListener('pointerenter', (e) => {
        state.hoverSectionIdx = idx;
        updateSectionHighlight();
        showSectionTooltip(idx, e);
      });
      poly.addEventListener('pointermove', (e) => {
        if (state.hoverSectionIdx === idx) positionSectionTooltip(e);
      });
      poly.addEventListener('pointerleave', () => {
        state.hoverSectionIdx = -1;
        updateSectionHighlight();
        hideSectionTooltip();
      });
      poly.addEventListener('click', (e) => {
        e.stopPropagation();
        state.lockedSectionIdx = state.lockedSectionIdx === idx ? -1 : idx;
        updateSectionHighlight();
        if (state.lockedSectionIdx === idx) showSectionTooltip(idx, e);
        else hideSectionTooltip();
      });
    }
    el.layerSections.appendChild(poly);

    // Фон-подсветка поверх штриховки для выреза при наведении
    if (sec.effectiveHole && isActive) {
      el.layerSections.appendChild(svgEl('polygon', {
        points: ptsStr, fill: dark ? 'rgba(251,113,133,0.22)' : 'rgba(225,29,72,0.16)',
        stroke: 'none', style: 'pointer-events:none;',
      }));
    }

    // Подпись площади на КАЖДОМ участке, включая полосы Гаусса (±)!
    const c = GEO.centroid(sec.pts);
    const sc = worldToScreen(c.x, c.y);
    let ly = sc.y;
    // Разводим близкие подписи по вертикали (особенно актуально для Гаусса)
    for (const pl of placedLabels) {
      if (Math.abs(pl.x - sc.x) < 58 && Math.abs(pl.y - ly) < 20) {
        ly += 22;
      }
    }
    placedLabels.push({ x: sc.x, y: ly });

    const areaText = sec.type === 'gauss'
      ? `${sec.signedContrib >= 0 ? '+' : '−'}${GEO.fmtDisp(Math.abs(sec.signedContrib), 3)} м²`
      : `${sec.effectiveHole ? '−' : ''}${GEO.fmtDisp(Math.abs(sec.area), 3)} м²`;

    const pillOpts = sec.type === 'gauss'
      ? {
          bg: dark ? 'rgba(15,23,42,0.9)' : 'rgba(255,255,255,0.92)',
          stroke: strokeCol,
          color: strokeCol,
          fontSize: isActive ? 11.5 : 10,
          h: 18,
          strokeWidth: isActive ? 2 : 1,
        }
      : null;

    if (pillOpts) {
      const g = appendPillLabel(el.layerSectionLabels, sc.x, ly, areaText, pillOpts);
      g.setAttribute('style', 'pointer-events:none;');
    } else {
      const txt = svgEl('text', {
        x: sc.x, y: ly + 4, 'text-anchor': 'middle',
        fill: strokeCol, 'font-size': isActive ? 13 : 11.5, 'font-weight': '700',
        'font-family': 'JetBrains Mono, ui-monospace, monospace',
        class: 'svg-text-halo',
        style: 'pointer-events:none;',
      }, areaText);
      el.layerSectionLabels.appendChild(txt);
    }
  });
}

export function updateSectionHighlight() {
  const activeIdx = state.hoverSectionIdx >= 0 ? state.hoverSectionIdx : state.lockedSectionIdx;
  el.layerSections.querySelectorAll('.section-poly').forEach(p => {
    const idx = Number(p.getAttribute('data-sec-idx'));
    p.setAttribute('stroke-width', idx === activeIdx ? '2.6' : '1.2');
    p.setAttribute('fill-opacity', idx === activeIdx ? '1' : '0.82');
  });
  el.sectionsList.querySelectorAll('[data-sec-card]').forEach(c => {
    const idx = Number(c.getAttribute('data-sec-card'));
    c.classList.toggle('ring-2', idx === activeIdx);
    c.classList.toggle('ring-sky-500', idx === activeIdx);
  });
  renderHelpers();
}

export function renderHelpers() {
  el.layerHelpers.innerHTML = '';
  const activeIdx = state.hoverSectionIdx >= 0 ? state.hoverSectionIdx : state.lockedSectionIdx;
  const dark = state.theme === 'dark';

  const drawSectionHelpers = (sec, isActive) => {
    const g = svgEl('g', { opacity: isActive ? '1' : '0.82', style: 'pointer-events:none;' });
    (sec.helpers || []).forEach(h => {
      if (h.type === 'height') {
        const a = worldToScreen(h.p1.x, h.p1.y), b = worldToScreen(h.p2.x, h.p2.y);
        g.appendChild(svgEl('line', {
          x1: a.x, y1: a.y, x2: b.x, y2: b.y,
          stroke: dark ? '#fbbf24' : '#d97706', 'stroke-width': isActive ? 2.2 : 1.7, 'stroke-dasharray': '5 4',
        }));
        if (h.text) {
          appendPillLabel(g, 0.5 * (a.x + b.x), 0.5 * (a.y + b.y), h.text, {
            bg: dark ? '#78350f' : '#fef3c7', stroke: dark ? '#fbbf24' : '#d97706',
            color: dark ? '#fef3c7' : '#78350f', fontSize: 10.5, h: 18,
          });
        }
      } else if (h.type === 'rightAngle') {
        // Для неактивных прямоугольников не дублируем уголки, чтобы не загромождать чертёж
        if (!isActive && sec.type === 'rect') return;
        const c = worldToScreen(h.at.x, h.at.y);
        const p1 = worldToScreen(h.p1.x, h.p1.y), p2 = worldToScreen(h.p2.x, h.p2.y);
        const v1x = p1.x - c.x, v1y = p1.y - c.y, l1 = Math.hypot(v1x, v1y);
        const v2x = p2.x - c.x, v2y = p2.y - c.y, l2 = Math.hypot(v2x, v2y);
        if (l1 > 10 && l2 > 10) {
          const sz = isActive ? 11 : 9.5;
          const u1x = (v1x / l1) * sz, u1y = (v1y / l1) * sz;
          const u2x = (v2x / l2) * sz, u2y = (v2y / l2) * sz;
          g.appendChild(svgEl('path', {
            d: `M${c.x + u1x},${c.y + u1y} L${c.x + u1x + u2x},${c.y + u1y + u2y} L${c.x + u2x},${c.y + u2y}`,
            fill: 'none', stroke: dark ? '#fbbf24' : '#d97706', 'stroke-width': isActive ? 1.8 : 1.5,
          }));
        }
      } else if (h.type === 'projLabel') {
        const a = worldToScreen(h.p1.x, h.p1.y), b = worldToScreen(h.p2.x, h.p2.y);
        appendPillLabel(g, 0.5 * (a.x + b.x), 0.5 * (a.y + b.y) - 16, h.text, {
          bg: dark ? '#0c4a6e' : '#e0f2fe', stroke: dark ? '#38bdf8' : '#0284c7',
          color: dark ? '#e0f2fe' : '#0c4a6e', fontSize: 10, h: 17,
        });
      } else if (h.type === 'sideLabel' && isActive) {
        const a = worldToScreen(h.p1.x, h.p1.y), b = worldToScreen(h.p2.x, h.p2.y);
        appendPillLabel(g, 0.5 * (a.x + b.x), 0.5 * (a.y + b.y) - 18, h.text, {
          bg: dark ? '#1e293b' : '#ffffff', stroke: dark ? '#38bdf8' : '#0284c7',
          color: dark ? '#7dd3fc' : '#0369a1', fontSize: 10, h: 17,
        });
      } else if (h.type === 'diagHighlight' && isActive) {
        const a = worldToScreen(h.p1.x, h.p1.y), b = worldToScreen(h.p2.x, h.p2.y);
        g.appendChild(svgEl('line', {
          x1: a.x, y1: a.y, x2: b.x, y2: b.y,
          stroke: dark ? '#fbbf24' : '#ea580c', 'stroke-width': 2.5, 'stroke-dasharray': '7 4',
        }));
      }
    });
    if (g.childNodes.length > 0) el.layerHelpers.appendChild(g);
  };

  // Сначала рисуем постоянные вспомогательные линии неактивных участков, затем активный поверх них
  state.computed.sections.forEach((sec, idx) => {
    if (idx === activeIdx) return;
    drawSectionHelpers(sec, false);
  });
  if (activeIdx >= 0 && state.computed.sections[activeIdx]) {
    drawSectionHelpers(state.computed.sections[activeIdx], true);
  }
}

export function renderWallsAndDraft() {
  el.layerWalls.innerHTML = '';
  const dark = state.theme === 'dark';
  const selfHitSet = new Set();
  state.computed.selfHits.forEach(h => { selfHitSet.add(h.e1); selfHitSet.add(h.e2); });

  // Существующие стены
  state.edges.forEach(([u, v], i) => {
    const a = worldToScreen(state.points[u].x, state.points[u].y);
    const b = worldToScreen(state.points[v].x, state.points[v].y);
    const isLocked = isEdgeLocked(u, v);
    const isFict = isEdgeFictActive(u, v);
    const isSel = state.selectedEdges.has(i);
    const isHit = selfHitSet.has(i);
    const isHover = i === state.hoverEdgeIdx;
    const isTrimCut = state.mode === 'trim' && state.hoverTrimInfo && state.hoverTrimInfo.edgeIdx === i;

    let color = dark ? '#e2e8f0' : '#1e293b';
    let sw = 2.6;
    if (isHit) { color = '#f43f5e'; sw = 3.2; }
    else if (isSel) { color = '#38bdf8'; sw = 4; }
    else if (isFict) { color = dark ? '#c084fc' : '#9333ea'; sw = 3; }
    else if (isLocked) { color = dark ? '#fbbf24' : '#d97706'; sw = 3; }
    else if (isHover && state.mode !== 'trim') { color = '#38bdf8'; sw = 3.2; }

    el.layerWalls.appendChild(svgEl('line', {
      x1: a.x, y1: a.y, x2: b.x, y2: b.y,
      stroke: color, 'stroke-width': sw, 'stroke-linecap': 'round',
      opacity: isTrimCut ? 0.35 : 1,
    }));
  });

  // Подсветка инструмента «Обрезать»
  if (state.mode === 'trim' && state.hoverTrimInfo) {
    const { leftCut, rightCut } = state.hoverTrimInfo;
    const la = worldToScreen(leftCut.pt.x, leftCut.pt.y);
    const rb = worldToScreen(rightCut.pt.x, rightCut.pt.y);
    el.layerWalls.appendChild(svgEl('line', {
      x1: la.x, y1: la.y, x2: rb.x, y2: rb.y,
      stroke: '#f43f5e', 'stroke-width': 4.5, 'stroke-dasharray': '7 4',
    }));
    [leftCut, rightCut].forEach(c => {
      if (c.otherEdgeIdx >= 0) {
        const sp = worldToScreen(c.pt.x, c.pt.y);
        el.layerWalls.appendChild(svgEl('circle', { cx: sp.x, cy: sp.y, r: 6, fill: '#10b981', stroke: '#ffffff', 'stroke-width': 2 }));
        appendPillLabel(el.layerWalls, sp.x, sp.y - 18, '+ новая точка', { bg: '#059669', stroke: '#10b981', color: '#fff', fontSize: 10, h: 17 });
      }
    });
  }

  // Предпросмотр направленного редактирования стены + красный пунктирный разрыв
  if (state.wallEditPreview) {
    const plan = state.wallEditPreview;
    state.edges.forEach(([a, b], i) => {
      const pa = worldToScreen(plan.newPoints[a].x, plan.newPoints[a].y);
      const pb = worldToScreen(plan.newPoints[b].x, plan.newPoints[b].y);
      if (i === plan.edgeIdx || plan.movedVerts.has(a) || plan.movedVerts.has(b)) {
        el.layerWalls.appendChild(svgEl('line', {
          x1: pa.x, y1: pa.y, x2: pb.x, y2: pb.y,
          stroke: plan.isConflict ? '#f43f5e' : '#38bdf8',
          'stroke-width': 2.5, 'stroke-dasharray': '6 4',
        }));
      }
    });
    plan.gaps.forEach(g => {
      const fa = worldToScreen(g.from.x, g.from.y), tb = worldToScreen(g.to.x, g.to.y);
      el.layerWalls.appendChild(svgEl('line', {
        x1: fa.x, y1: fa.y, x2: tb.x, y2: tb.y,
        stroke: '#e11d48', 'stroke-width': 3.5, 'stroke-dasharray': '4 3',
      }));
      if (g.len > 0.002) {
        appendPillLabel(el.layerWalls, 0.5 * (fa.x + tb.x), 0.5 * (fa.y + tb.y) - 16, `разрыв ${fmtLen(g.len)}`, {
          bg: '#e11d48', stroke: '#fda4af', color: '#fff', fontSize: 10, h: 18,
        });
      }
    });
  }

  // Предпросмотр AutoCAD Stretch / Move (с учётом закреплённых углов 🔒)
  if (state.transformOp) {
    const { basePoints, origVerts, dx, dy, kind } = state.transformOp;
    const previewPts = computeConstrainedTransformPoints(basePoints, origVerts, dx, dy);
    state.edges.forEach(([u, v]) => {
      if (origVerts.has(u) || origVerts.has(v)) {
        const a = worldToScreen(previewPts[u].x, previewPts[u].y);
        const b = worldToScreen(previewPts[v].x, previewPts[v].y);
        el.layerWalls.appendChild(svgEl('line', {
          x1: a.x, y1: a.y, x2: b.x, y2: b.y,
          stroke: kind === 'stretch' ? '#38bdf8' : '#818cf8',
          'stroke-width': 2.6, 'stroke-dasharray': '6 4',
        }));
        const midLen = GEO.dist(previewPts[u], previewPts[v]);
        if (origVerts.has(u) !== origVerts.has(v)) {
          appendPillLabel(el.layerWalls, 0.5 * (a.x + b.x), 0.5 * (a.y + b.y), fmtLen(midLen), {
            bg: '#0284c7', stroke: '#7dd3fc', color: '#fff', fontSize: 10, h: 17,
          });
        }
      }
    });
  }

  // Черновая линия в режиме «Линия» + отслеживание AutoCAD + перпендикуляр ⊥
  if (state.mode === 'draw' && state.mouseInside) {
    const tgt = getDraftTargetPoint(state.mouseWorld);
    el.cutoutIndicator.classList.toggle('hidden', !tgt.isInsideCutout);

    // Вспомогательные пунктирные линии отслеживания и продления
    tgt.guides.forEach(g => {
      const p1 = worldToScreen(g.p1.x, g.p1.y), p2 = worldToScreen(g.p2.x, g.p2.y);
      el.layerWalls.appendChild(svgEl('line', {
        x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y,
        stroke: g.kind === 'ext' ? '#22d3ee' : '#10b981',
        'stroke-width': 1.4, 'stroke-dasharray': '5 4',
      }));
    });

    const sp = worldToScreen(tgt.pt.x, tgt.pt.y);
    const draftColor = tgt.isInsideCutout ? '#f43f5e' : '#38bdf8';

    if (state.activeVertexIdx >= 0 && state.points[state.activeVertexIdx]) {
      const ap = worldToScreen(state.points[state.activeVertexIdx].x, state.points[state.activeVertexIdx].y);
      el.layerWalls.appendChild(svgEl('line', {
        x1: ap.x, y1: ap.y, x2: sp.x, y2: sp.y,
        stroke: draftColor, 'stroke-width': 2.6, 'stroke-dasharray': '6 4',
      }));
      const dLen = GEO.dist(state.points[state.activeVertexIdx], tgt.pt);
      if (dLen > 0.001) {
        appendPillLabel(el.layerWalls, 0.5 * (ap.x + sp.x), 0.5 * (ap.y + sp.y) - 14,
          `${tgt.isInsideCutout ? '− ' : ''}${fmtLen(dLen)}`,
          { bg: tgt.isInsideCutout ? '#be123c' : '#0369a1', stroke: draftColor, color: '#fff', fontSize: 10.5, h: 18 }
        );
      }

      // Символ прямого угла при привязке перпендикуляра ⊥
      if (tgt.perpInfo) {
        const pEdgeA = worldToScreen(state.points[tgt.perpInfo.u].x, state.points[tgt.perpInfo.u].y);
        const pEdgeB = worldToScreen(state.points[tgt.perpInfo.v].x, state.points[tgt.perpInfo.v].y);
        el.layerWalls.appendChild(svgEl('line', { x1: pEdgeA.x, y1: pEdgeA.y, x2: pEdgeB.x, y2: pEdgeB.y, stroke: '#10b981', 'stroke-width': 3.5, opacity: 0.7 }));
        const vx1 = ap.x - sp.x, vy1 = ap.y - sp.y, l1 = Math.hypot(vx1, vy1);
        const vx2 = pEdgeA.x - sp.x, vy2 = pEdgeA.y - sp.y, l2 = Math.hypot(vx2, vy2);
        if (l1 > 10 && l2 > 10) {
          const sz = 11;
          const ux1 = (vx1 / l1) * sz, uy1 = (vy1 / l1) * sz;
          const ux2 = (vx2 / l2) * sz, uy2 = (vy2 / l2) * sz;
          el.layerWalls.appendChild(svgEl('path', {
            d: `M${sp.x + ux1},${sp.y + uy1} L${sp.x + ux1 + ux2},${sp.y + uy1 + uy2} L${sp.x + ux2},${sp.y + uy2}`,
            fill: 'none', stroke: '#10b981', 'stroke-width': 2,
          }));
        }
      }
    } else {
      el.layerWalls.appendChild(svgEl('circle', { cx: sp.x, cy: sp.y, r: 5, fill: draftColor, stroke: '#fff', 'stroke-width': 1.5 }));
    }

    if (tgt.snapLabel) {
      appendPillLabel(el.layerWalls, sp.x, sp.y + 20, tgt.snapLabel, {
        bg: tgt.isInsideCutout ? '#be123c' : (tgt.perpInfo ? '#059669' : '#0f172a'),
        stroke: tgt.isInsideCutout ? '#fb7185' : (tgt.perpInfo ? '#34d399' : '#38bdf8'),
        color: '#fff', fontSize: 10, h: 17,
      });
    }
  } else {
    el.cutoutIndicator.classList.add('hidden');
  }

  // Превью линии в режиме «Соединить»
  if (state.mode === 'connect' && state.connectStartIdx >= 0 && state.mouseInside && state.points[state.connectStartIdx]) {
    const a = worldToScreen(state.points[state.connectStartIdx].x, state.points[state.connectStartIdx].y);
    const b = worldToScreen(state.mouseWorld.x, state.mouseWorld.y);
    el.layerWalls.appendChild(svgEl('line', {
      x1: a.x, y1: a.y, x2: b.x, y2: b.y,
      stroke: '#a855f7', 'stroke-width': 2.5, 'stroke-dasharray': '5 4',
    }));
  }

  // Превью и привязки инструмента «Замер»
  if (state.mode === 'measure') {
    const em = '#10b981';
    const ms = state.measureStart;
    const mh = state.mouseInside ? state.measureHover : null;
    if (ms) {
      const sa = worldToScreen(ms.x, ms.y);
      el.layerWalls.appendChild(svgEl('circle', { cx: sa.x, cy: sa.y, r: 9, fill: 'none', stroke: em, 'stroke-width': 2, class: 'pulse-ring' }));
      el.layerWalls.appendChild(svgEl('circle', { cx: sa.x, cy: sa.y, r: 5.5, fill: em, stroke: '#fff', 'stroke-width': 1.8 }));
      if (mh && Math.hypot(mh.x - ms.x, mh.y - ms.y) > 0.005) {
        const sb = worldToScreen(mh.x, mh.y);
        el.layerWalls.appendChild(svgEl('line', {
          x1: sa.x, y1: sa.y, x2: sb.x, y2: sb.y,
          stroke: em, 'stroke-width': 2.4, 'stroke-dasharray': '6 4',
        }));
        const dM = GEO.dist(ms, mh);
        appendPillLabel(el.layerWalls, 0.5 * (sa.x + sb.x), 0.5 * (sa.y + sb.y), `${mh.perp ? '⊥ ' : ''}${fmtLen(dM)}`, {
          bg: dark ? '#064e3b' : '#d1fae5', stroke: em, color: dark ? '#a7f3d0' : '#065f46', fontSize: 10.5, h: 19,
        });
        if (mh.perp && mh.wallP0 && mh.wallP1) {
          const c = sb;
          const p1s = worldToScreen(ms.x, ms.y);
          const p2s = worldToScreen(mh.wallP0.x, mh.wallP0.y);
          const v1x = p1s.x - c.x, v1y = p1s.y - c.y, l1 = Math.hypot(v1x, v1y);
          const v2x = p2s.x - c.x, v2y = p2s.y - c.y, l2 = Math.hypot(v2x, v2y);
          if (l1 > 10 && l2 > 10) {
            const sz = 10;
            const u1x = (v1x / l1) * sz, u1y = (v1y / l1) * sz;
            const u2x = (v2x / l2) * sz, u2y = (v2y / l2) * sz;
            el.layerWalls.appendChild(svgEl('path', {
              d: `M${c.x + u1x},${c.y + u1y} L${c.x + u1x + u2x},${c.y + u1y + u2y} L${c.x + u2x},${c.y + u2y}`,
              fill: 'none', stroke: em, 'stroke-width': 1.8,
            }));
          }
        }
      }
    }
    if (mh) {
      const sh = worldToScreen(mh.x, mh.y);
      if (mh.kind === 'mid' || mh.kind === 'edge' || mh.kind === 'base' || mh.kind === 'virt') {
        el.layerWalls.appendChild(svgEl('polygon', {
          points: `${sh.x},${sh.y - 6.5} ${sh.x + 6.5},${sh.y} ${sh.x},${sh.y + 6.5} ${sh.x - 6.5},${sh.y}`,
          fill: em, stroke: '#fff', 'stroke-width': 1.6,
        }));
      } else {
        el.layerWalls.appendChild(svgEl('circle', { cx: sh.x, cy: sh.y, r: 6.5, fill: 'none', stroke: em, 'stroke-width': 2.2 }));
      }
      if (mh.snapLabel) {
        appendPillLabel(el.layerWalls, sh.x, sh.y - 18, mh.snapLabel, {
          bg: dark ? '#064e3b' : '#ecfdf5', stroke: em, color: dark ? '#a7f3d0' : '#065f46', fontSize: 10, h: 17,
        });
      }
    }
  }

  // Превью точки разбиения в режиме «Точки»
  if (state.mode === 'points' && state.mouseInside && state.hoverEdgeIdx >= 0) {
    const [u, v] = state.edges[state.hoverEdgeIdx];
    const pr = GEO.projectOntoLine(state.mouseWorld, state.points[u], state.points[v]);
    const sp = worldToScreen(pr.x, pr.y);
    el.layerWalls.appendChild(svgEl('circle', { cx: sp.x, cy: sp.y, r: 5.5, fill: '#f59e0b', stroke: '#fff', 'stroke-width': 1.8 }));
  }

  // Рамка выделения AutoCAD (слева направо — синяя Window, справа налево — зелёная Crossing)
  if (state.selBox) {
    const { startScreen, currScreen } = state.selBox;
    const x = Math.min(startScreen.x, currScreen.x);
    const y = Math.min(startScreen.y, currScreen.y);
    const w = Math.abs(currScreen.x - startScreen.x);
    const h = Math.abs(currScreen.y - startScreen.y);
    const crossing = currScreen.x < startScreen.x;
    el.layerWalls.appendChild(svgEl('rect', {
      x, y, width: w, height: h,
      fill: crossing ? 'rgba(16,185,129,0.16)' : 'rgba(56,189,248,0.16)',
      stroke: crossing ? '#10b981' : '#38bdf8',
      'stroke-width': 1.5,
      'stroke-dasharray': crossing ? '6 3' : 'none',
    }));
  }
}

// Отрисовка внутренних оснований (GD), линий разбиения (FT₁), отрезков стен (DT₁/T₁E), диагоналей (IK) и ромбов T₁
export function renderInternalMeasures() {
  el.layerInternalMeasures.innerHTML = '';
  const dark = state.theme === 'dark';
  const disablePtr = state.mode === 'trim' || state.mode === 'draw' || state.mode === 'points' || state.mode === 'connect' || state.mode === 'measure';
  const drawnKeys = new Set();

  // 1) Основания трапеций (например, GD)
  state.computed.sections.forEach(sec => {
    const mb = sec.manualBaseInfo;
    if (!mb || drawnKeys.has(mb.key)) return;
    drawnKeys.add(mb.key);
    const a = worldToScreen(mb.p1.x, mb.p1.y), b = worldToScreen(mb.p2.x, mb.p2.y);
    const col = mb.hasManual ? (dark ? '#34d399' : '#059669') : (dark ? '#38bdf8' : '#0284c7');
    const g = svgEl('g', { class: 'internal-base-group', style: disablePtr ? 'pointer-events:none;' : '' });
    g.appendChild(svgEl('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: col, 'stroke-width': 2.2, 'stroke-dasharray': mb.hasManual ? 'none' : '5 4' }));
    const txt = mb.hasManual ? `✓ ${mb.baseName}: ${fmtLen(mb.effectiveLen)}` : `↔ ${mb.baseName}: ${fmtLen(mb.effectiveLen)}`;
    const mx = 0.5 * (a.x + b.x), my = 0.5 * (a.y + b.y);
    const approxW = Math.max(58, txt.length * 6.8 + 14);
    g.appendChild(svgEl('rect', {
      x: mx - approxW / 2, y: my - 10, width: approxW, height: 20, rx: 10,
      fill: dark ? '#0c4a6e' : '#e0f2fe', stroke: col, 'stroke-width': 1.4, class: 'internal-base-pill',
    }));
    g.appendChild(svgEl('text', {
      x: mx, y: my + 3.5, 'text-anchor': 'middle', fill: dark ? '#e0f2fe' : '#0c4a6e',
      'font-size': 10.5, 'font-weight': '600', 'font-family': 'JetBrains Mono, ui-monospace, monospace',
    }, txt));
    if (!disablePtr) {
      g.addEventListener('click', (e) => {
        e.stopPropagation();
        openBasePopover(mb, getLocalScreen(e));
      });
    }
    el.layerInternalMeasures.appendChild(g);
  });

  // 2) Обязательные/расчётные сегменты (FT₁, DT₁, T₁E, IK)
  const wallOffsetCount = new Map();
  state.computed.requiredSegs.forEach(mb => {
    if (drawnKeys.has(mb.key)) return;
    drawnKeys.add(mb.key);
    const a = worldToScreen(mb.p1.x, mb.p1.y), b = worldToScreen(mb.p2.x, mb.p2.y);
    const isNeed = mb.needsMeasure;
    const isCalc = mb.method === 'pythagoras' || mb.method === 'cosines';
    const isComp = mb.method === 'wallComplement';
    const isDiag = mb.kind === 'triDiag';

    const col = mb.hasManual ? (dark ? '#34d399' : '#059669')
      : (isNeed ? (dark ? '#fbbf24' : '#d97706')
      : (dark ? '#94a3b8' : '#475569'));
    const bg = mb.hasManual ? (dark ? '#064e3b' : '#d1fae5')
      : (isNeed ? (dark ? '#78350f' : '#fef3c7')
      : (dark ? '#1e293b' : '#f1f5f9'));
    const fg = mb.hasManual ? (dark ? '#a7f3d0' : '#065f46')
      : (isNeed ? (dark ? '#fef3c7' : '#78350f')
      : (dark ? '#cbd5e1' : '#334155'));

    const g = svgEl('g', { class: 'internal-base-group', style: disablePtr ? 'pointer-events:none;' : '' });
    let lx = 0.5 * (a.x + b.x), ly = 0.5 * (a.y + b.y);

    // Для отрезков вдоль стены (subWall) делаем выносную размерную линию в стиле AutoCAD!
    if (mb.kind === 'subWall') {
      const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy) || 1;
      // Нормаль наружу от стены
      let nx = -dy / len, ny = dx / len;
      const cnt = wallOffsetCount.get(mb.parentWallKey) || 0;
      wallOffsetCount.set(mb.parentWallKey, cnt + 1);
      const off = 28 + cnt * 22;
      const aOff = { x: a.x + nx * off, y: a.y + ny * off };
      const bOff = { x: b.x + nx * off, y: b.y + ny * off };
      g.appendChild(svgEl('line', { x1: a.x, y1: a.y, x2: aOff.x + nx * 4, y2: aOff.y + ny * 4, stroke: col, 'stroke-width': 1, opacity: 0.7 }));
      g.appendChild(svgEl('line', { x1: b.x, y1: b.y, x2: bOff.x + nx * 4, y2: bOff.y + ny * 4, stroke: col, 'stroke-width': 1, opacity: 0.7 }));
      g.appendChild(svgEl('line', { x1: aOff.x, y1: aOff.y, x2: bOff.x, y2: bOff.y, stroke: col, 'stroke-width': 1.8, 'stroke-dasharray': isNeed ? '5 3' : 'none' }));
      lx = 0.5 * (aOff.x + bOff.x);
      ly = 0.5 * (aOff.y + bOff.y);
    } else {
      g.appendChild(svgEl('line', {
        x1: a.x, y1: a.y, x2: b.x, y2: b.y,
        stroke: col, 'stroke-width': isNeed ? 2.2 : 1.7, 'stroke-dasharray': '6 4',
      }));
    }

    const shownLen = mb.effectiveLen;
    const txt = mb.hasManual ? `✓ ${mb.baseName}: ${fmtLen(shownLen)}`
      : (isComp ? `↔ ${mb.baseName}: ${fmtLen(shownLen)}`
      : (isNeed ? `📏 ${mb.baseName}: ${fmtLen(shownLen)}?`
      : (isDiag ? `⟋ ${mb.baseName}: ${fmtLen(shownLen)} (расч.)`
      : (isCalc ? `↔ ${mb.baseName}: ${fmtLen(shownLen)} (расч.)` : `↔ ${mb.baseName}: ${fmtLen(shownLen)}`))));

    const approxW = Math.max(54, txt.length * 6.3 + 14);
    g.appendChild(svgEl('rect', {
      x: lx - approxW / 2, y: ly - 9.5, width: approxW, height: 19, rx: 9.5,
      fill: bg, stroke: col, 'stroke-width': 1.3, class: 'internal-base-pill',
    }));
    g.appendChild(svgEl('text', {
      x: lx, y: ly + 3.5, 'text-anchor': 'middle', fill: fg,
      'font-size': 10, 'font-weight': '600', 'font-family': 'JetBrains Mono, ui-monospace, monospace',
    }, txt));
    if (!disablePtr) {
      g.addEventListener('click', (e) => {
        e.stopPropagation();
        openBasePopover(mb, getLocalScreen(e));
      });
    }
    el.layerInternalMeasures.appendChild(g);
  });

  // 2.5) Дополнительные ручные замеры пользователя (pair_u_v), не вошедшие в обязательные сегменты
  Object.entries(state.manualBases || {}).forEach(([k, val]) => {
    if (drawnKeys.has(k) || !Number.isFinite(val) || val <= 0.001) return;
    const m = /^pair_(\d+)_(\d+)$/.exec(k);
    if (!m) return;
    const u = Number(m[1]), v = Number(m[2]);
    if (!state.points[u] || !state.points[v]) return;
    drawnKeys.add(k);
    const p1 = state.points[u], p2 = state.points[v];
    const a = worldToScreen(p1.x, p1.y), b = worldToScreen(p2.x, p2.y);
    const col = dark ? '#34d399' : '#059669';
    const baseName = `${vertexLabel(Math.min(u, v))}${vertexLabel(Math.max(u, v))}`;
    const geomLen = GEO.dist(p1, p2);
    const g = svgEl('g', { class: 'internal-base-group', style: disablePtr ? 'pointer-events:none;' : '' });
    g.appendChild(svgEl('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: col, 'stroke-width': 1.8, 'stroke-dasharray': '6 4', opacity: 0.85 }));
    const txt = `✓ ${baseName}: ${fmtLen(val)} (доп.)`;
    const mx = 0.5 * (a.x + b.x), my = 0.5 * (a.y + b.y);
    const approxW = Math.max(66, txt.length * 6.2 + 14);
    g.appendChild(svgEl('rect', {
      x: mx - approxW / 2, y: my - 9.5, width: approxW, height: 19, rx: 9.5,
      fill: dark ? '#064e3b' : '#d1fae5', stroke: col, 'stroke-width': 1.3, class: 'internal-base-pill',
    }));
    g.appendChild(svgEl('text', {
      x: mx, y: my + 3.5, 'text-anchor': 'middle', fill: dark ? '#a7f3d0' : '#065f46',
      'font-size': 10, 'font-weight': '600', 'font-family': 'JetBrains Mono, ui-monospace, monospace',
    }, txt));
    if (!disablePtr) {
      g.addEventListener('click', (e) => {
        e.stopPropagation();
        openBasePopover({
          key: k, baseName, kind: 'triDiag', p1, p2,
          geomLen, derivedLen: geomLen, hasManual: true, manualVal: val,
          effectiveLen: val, method: 'manual',
        }, getLocalScreen(e));
      });
    }
    el.layerInternalMeasures.appendChild(g);
  });

  // 2.6) Пользовательские замеры с привязкой к линиям / перпендикулярам (state.customMeasures)
  (state.customMeasures || []).forEach(cm => {
    const p1 = resolveMeasurePoint(cm.ref1, cm.p1);
    const p2 = resolveMeasurePoint(cm.ref2, cm.p2);
    if (GEO.dist(p1, p2) < 0.005) return;
    const a = worldToScreen(p1.x, p1.y), b = worldToScreen(p2.x, p2.y);
    const col = dark ? '#34d399' : '#059669';
    const g = svgEl('g', { class: 'internal-base-group', style: disablePtr ? 'pointer-events:none;' : '' });
    g.appendChild(svgEl('line', { x1: a.x, y1: a.y, x2: b.x, y2: b.y, stroke: col, 'stroke-width': 1.8, 'stroke-dasharray': '5 4', opacity: 0.9 }));
    g.appendChild(svgEl('circle', { cx: a.x, cy: a.y, r: 3.5, fill: col, stroke: '#fff', 'stroke-width': 1 }));
    g.appendChild(svgEl('circle', { cx: b.x, cy: b.y, r: 3.5, fill: col, stroke: '#fff', 'stroke-width': 1 }));
    const txt = `✓ ${cm.label}: ${fmtLen(cm.len)}`;
    const mx = 0.5 * (a.x + b.x), my = 0.5 * (a.y + b.y);
    const approxW = Math.max(66, txt.length * 6.2 + 14);
    g.appendChild(svgEl('rect', {
      x: mx - approxW / 2, y: my - 9.5, width: approxW, height: 19, rx: 9.5,
      fill: dark ? '#064e3b' : '#d1fae5', stroke: col, 'stroke-width': 1.3, class: 'internal-base-pill',
    }));
    g.appendChild(svgEl('text', {
      x: mx, y: my + 3.5, 'text-anchor': 'middle', fill: dark ? '#a7f3d0' : '#065f46',
      'font-size': 10, 'font-weight': '600', 'font-family': 'JetBrains Mono, ui-monospace, monospace',
    }, txt));
    if (!disablePtr) {
      g.addEventListener('click', (e) => {
        e.stopPropagation();
        const geomLen = GEO.dist(p1, p2);
        openBasePopover({
          key: cm.id, baseName: cm.label, kind: 'customMeasure',
          customId: cm.id, p1, p2, perp: !!cm.perp,
          geomLen, derivedLen: geomLen,
          hasManual: true, manualVal: cm.len, effectiveLen: cm.len, method: 'manual',
          ref1: cm.ref1, ref2: cm.ref2,
        }, getLocalScreen(e));
      });
    }
    el.layerInternalMeasures.appendChild(g);
  });

  // 3) Маркеры-ромбы виртуальных точек разбиения T₁, T₂...
  state.computed.virtPoints.forEach(vp => {
    const sp = worldToScreen(vp.x, vp.y);
    const g = svgEl('g', { class: 'virt-point-group' });
    g.appendChild(svgEl('polygon', {
      points: `${sp.x},${sp.y - 6} ${sp.x + 6},${sp.y} ${sp.x},${sp.y + 6} ${sp.x - 6},${sp.y}`,
      fill: '#f59e0b', stroke: '#ffffff', 'stroke-width': 1.5,
    }));
    g.appendChild(svgEl('text', {
      x: sp.x + 9, y: sp.y - 7, fill: dark ? '#fde68a' : '#92400e',
      'font-size': 11, 'font-weight': '700', class: 'svg-text-halo',
    }, vp.label));
    el.layerInternalMeasures.appendChild(g);
  });
}

// Внутренние дуги и подписи углов (для замкнутых контуров и незавершённых фигур!)
export function renderAngles() {
  el.layerAngles.innerHTML = '';
  if (!state.showAngles) return;
  const dark = state.theme === 'dark';
  const disablePtr = state.mode === 'trim' || state.mode === 'draw' || state.mode === 'points' || state.mode === 'measure';
  const drawnVerts = new Set();

  const drawAngleArcAndBadge = (curr, prev, next, vIdx, deg, aNext, sweepDeg) => {
    const sc = worldToScreen(curr.x, curr.y);
    const isLocked = vIdx >= 0 && isAngleLocked(vIdx);
    const isRight = Math.abs(deg - 90) < 0.8;
    const arcColor = dark ? '#fbbf24' : '#d97706';

    if (isRight) {
      const pA = worldToScreen(prev.x, prev.y);
      const pB = worldToScreen(next.x, next.y);
      const l1 = Math.hypot(pA.x - sc.x, pA.y - sc.y) || 1;
      const l2 = Math.hypot(pB.x - sc.x, pB.y - sc.y) || 1;
      const sz = 11;
      const u1x = ((pA.x - sc.x) / l1) * sz, u1y = ((pA.y - sc.y) / l1) * sz;
      const u2x = ((pB.x - sc.x) / l2) * sz, u2y = ((pB.y - sc.y) / l2) * sz;
      el.layerAngles.appendChild(svgEl('path', {
        d: `M${sc.x + u1x},${sc.y + u1y} L${sc.x + u1x + u2x},${sc.y + u1y + u2y} L${sc.x + u2x},${sc.y + u2y}`,
        fill: 'none', stroke: arcColor, 'stroke-width': isLocked ? 2.4 : 1.7,
        style: 'pointer-events:none;',
      }));
    } else {
      const r = 18;
      const aPrev = aNext + (sweepDeg * Math.PI) / 180;
      const sx1 = sc.x + r * Math.cos(aNext), sy1 = sc.y - r * Math.sin(aNext);
      const sx2 = sc.x + r * Math.cos(aPrev), sy2 = sc.y - r * Math.sin(aPrev);
      const largeArc = sweepDeg > 180 ? 1 : 0;
      // Из-за перевёрнутой оси Y на экране увеличение math-угла = CCW = sweep-flag 0!
      el.layerAngles.appendChild(svgEl('path', {
        d: `M${sx1.toFixed(1)},${sy1.toFixed(1)} A${r},${r} 0 ${largeArc},0 ${sx2.toFixed(1)},${sy2.toFixed(1)}`,
        fill: 'none', stroke: arcColor, 'stroke-width': isLocked ? 2.4 : 1.6,
        style: 'pointer-events:none;',
      }));
    }

    // Подпись строго на биссектрисе угла
    const aMid = aNext + (sweepDeg * Math.PI) / 360;
    const lr = isRight ? 28 : 31;
    const lx = sc.x + lr * Math.cos(aMid);
    const ly = sc.y - lr * Math.sin(aMid);
    const angStr = `${isLocked ? '🔒' : ''}${fmtAngle(deg)}°`;

    const g = svgEl('g', {
      class: 'angle-badge-group',
      style: disablePtr ? 'pointer-events:none;' : '',
    });
    const approxW = Math.max(24, angStr.length * 6.4 + 8);
    g.appendChild(svgEl('rect', {
      x: lx - approxW / 2, y: ly - 8, width: approxW, height: 16, rx: 5,
      fill: isLocked ? (dark ? 'rgba(120,53,15,0.92)' : 'rgba(254,243,199,0.95)') : 'transparent',
      stroke: isLocked ? arcColor : 'transparent', 'stroke-width': 1,
      class: 'angle-badge-pill',
    }));
    g.appendChild(svgEl('text', {
      x: lx, y: ly + 3.5, 'text-anchor': 'middle',
      fill: dark ? '#fcd34d' : '#b45309', 'font-size': 10.5, 'font-weight': '700',
      'font-family': 'JetBrains Mono, ui-monospace, monospace',
      class: isLocked ? '' : 'svg-text-halo',
    }, angStr));
    if (!disablePtr && vIdx >= 0) {
      g.addEventListener('pointerdown', (e) => e.stopPropagation());
      g.addEventListener('click', (e) => {
        e.stopPropagation();
        toggleAngleLock(vIdx);
      });
    }
    el.layerAngles.appendChild(g);
  };

  // 1) Углы замкнутых контуров (строго внутри CCW-полигона)
  state.computed.loops.forEach(loop => {
    const pts = loop.pts;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n];
      const curr = pts[i];
      const next = pts[(i + 1) % n];
      const vIdx = curr.vIdx;
      const deg = loop.angles[i];

      const aPrev = Math.atan2(prev.y - curr.y, prev.x - curr.x);
      const aNext = Math.atan2(next.y - curr.y, next.x - curr.x);
      let sweepDeg = ((aPrev - aNext) * 180) / Math.PI;
      while (sweepDeg < 0) sweepDeg += 360;
      while (sweepDeg >= 360) sweepDeg -= 360;

      if (vIdx >= 0) drawnVerts.add(vIdx);
      drawAngleArcAndBadge(curr, prev, next, vIdx, deg, aNext, sweepDeg);
    }
  });

  // 2) Углы незавершённых / разомкнутых фигур (вершины с ровно двумя стенами вне замкнутых контуров)
  const adj = new Map();
  state.edges.forEach(([u, v]) => {
    if (!state.points[u] || !state.points[v]) return;
    if (!adj.has(u)) adj.set(u, []);
    if (!adj.has(v)) adj.set(v, []);
    adj.get(u).push(v);
    adj.get(v).push(u);
  });

  state.points.forEach((curr, vIdx) => {
    if (drawnVerts.has(vIdx)) return;
    const nbrs = adj.get(vIdx);
    if (!nbrs || nbrs.length !== 2) return;
    const p1 = state.points[nbrs[0]];
    const p2 = state.points[nbrs[1]];
    if (!p1 || !p2) return;
    const l1 = Math.hypot(p1.x - curr.x, p1.y - curr.y);
    const l2 = Math.hypot(p2.x - curr.x, p2.y - curr.y);
    if (l1 < 1e-6 || l2 < 1e-6) return;

    const a1 = Math.atan2(p1.y - curr.y, p1.x - curr.x);
    const a2 = Math.atan2(p2.y - curr.y, p2.x - curr.x);
    let ccw12 = ((a2 - a1) * 180) / Math.PI;
    while (ccw12 < 0) ccw12 += 360;
    while (ccw12 >= 360) ccw12 -= 360;

    // Выбираем меньший угол (≤ 180°) для наглядной дуги на незавершённой фигуре
    let aStart, sweepDeg, prev, next;
    if (ccw12 <= 180) {
      aStart = a1;
      sweepDeg = ccw12;
      next = p1;
      prev = p2;
    } else {
      aStart = a2;
      sweepDeg = 360 - ccw12;
      next = p2;
      prev = p1;
    }
    drawAngleArcAndBadge(curr, prev, next, vIdx, sweepDeg, aStart, sweepDeg);
  });
}

export function renderWallLabels() {
  el.layerWallLabels.innerHTML = '';
  if (!state.showLabels) return;
  const dark = state.theme === 'dark';
  const disablePtr = state.mode === 'trim' || state.mode === 'measure';

  state.edges.forEach(([u, v], i) => {
    const a = worldToScreen(state.points[u].x, state.points[u].y);
    const b = worldToScreen(state.points[v].x, state.points[v].y);
    const mx = 0.5 * (a.x + b.x), my = 0.5 * (a.y + b.y);
    const geomLen = GEO.dist(state.points[u], state.points[v]);
    const hasFict = isEdgeFictActive(u, v);
    const isLocked = isEdgeLocked(u, v);
    const shownLen = getEffectiveEdgeLength(u, v, geomLen);
    const txt = `${isLocked ? '🔒' : ''}${hasFict ? '~' : ''}${fmtLen(shownLen)}`;

    const g = svgEl('g', {
      class: `wall-badge-group ${isLocked ? 'wall-badge-locked' : ''} ${hasFict ? 'wall-badge-fict' : ''}`,
      style: disablePtr ? 'pointer-events:none;' : '',
    });
    const approxW = Math.max(40, txt.length * 6.5 + 12);
    g.appendChild(svgEl('rect', {
      x: mx - approxW / 2, y: my - 10, width: approxW, height: 20, rx: 6,
      fill: hasFict ? (dark ? '#3b0764' : '#f3e8ff') : (dark ? '#0f172a' : '#ffffff'),
      stroke: hasFict ? (dark ? '#c084fc' : '#9333ea') : (isLocked ? (dark ? '#fbbf24' : '#d97706') : (dark ? '#334155' : '#cbd5e1')),
      'stroke-width': 1.3,
      class: 'wall-badge-rect',
    }));
    g.appendChild(svgEl('text', {
      x: mx, y: my + 3.5, 'text-anchor': 'middle',
      fill: hasFict ? (dark ? '#e9d5ff' : '#6b21a8') : (dark ? '#f1f5f9' : '#0f172a'),
      'font-size': 10.5, 'font-weight': '600',
      'font-family': 'JetBrains Mono, ui-monospace, monospace',
    }, txt));
    if (!disablePtr) {
      g.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.mode === 'edit') {
          state.selectedEdges.clear();
          state.selectedEdges.add(i);
          state.selectedFictEdgeKey = edgePairKey(u, v);
          updateSelectionBars();
          syncFictCardSelection();
          openWallPopover(i, getLocalScreen(e));
        }
      });
    }
    el.layerWallLabels.appendChild(g);
  });
}

export function renderVertices() {
  el.layerVertices.innerHTML = '';
  const dark = state.theme === 'dark';

  state.points.forEach((p, idx) => {
    const s = worldToScreen(p.x, p.y);
    const isActive = idx === state.activeVertexIdx || idx === state.connectStartIdx;
    const isSel = state.selectedVertices.has(idx);
    const isTracked = state.mode === 'draw' && state.trackedVertices.includes(idx);
    const isFree = getEdgeDegree(idx) === 0;
    const angLocked = isAngleLocked(idx);
    const ptLocked = isVertexLocked(idx);
    const isMergeTarget = idx === state.mergeTargetIdx;

    const g = svgEl('g', { class: 'vertex-group', 'data-vidx': idx });

    if (isMergeTarget) {
      g.appendChild(svgEl('circle', {
        cx: s.x, cy: s.y, r: 14, fill: 'rgba(16, 185, 129, 0.22)',
        stroke: '#10b981', 'stroke-width': 2.4, class: 'pulse-ring',
      }));
    }
    if (isActive) {
      g.appendChild(svgEl('circle', {
        cx: s.x, cy: s.y, r: 9, fill: 'none',
        stroke: '#38bdf8', 'stroke-width': 2.2, class: 'pulse-ring',
      }));
    }
    if (ptLocked) {
      g.appendChild(svgEl('circle', {
        cx: s.x, cy: s.y, r: 10.5, fill: 'none',
        stroke: '#ef4444', 'stroke-width': 1.8, 'stroke-dasharray': '3 2', opacity: 0.9,
      }));
    }
    if (isTracked) {
      g.appendChild(svgEl('path', {
        d: `M${s.x - 10},${s.y}H${s.x + 10}M${s.x},${s.y - 10}V${s.y + 10}`,
        stroke: '#10b981', 'stroke-width': 1.6,
      }));
    }

    const fillCol = ptLocked ? '#ef4444' : (isSel ? '#38bdf8' : (isFree ? '#f59e0b' : (dark ? '#0f172a' : '#ffffff')));
    const strokeCol = isActive ? '#38bdf8' : (isSel ? '#0284c7' : (ptLocked ? (dark ? '#fecaca' : '#7f1d1d') : (angLocked ? '#fbbf24' : (dark ? '#f8fafc' : '#0f172a'))));

    g.appendChild(svgEl('circle', { cx: s.x, cy: s.y, r: 13, fill: 'transparent' })); // Увеличенная зона тапа
    g.appendChild(svgEl('circle', {
      cx: s.x, cy: s.y, r: isSel || isActive || ptLocked ? 6.5 : 5.5,
      fill: fillCol, stroke: strokeCol, 'stroke-width': 2.4,
    }));
    if (ptLocked) {
      g.appendChild(svgEl('circle', {
        cx: s.x, cy: s.y, r: 2,
        fill: '#ffffff', style: 'pointer-events:none;',
      }));
    }
    const labelTxt = ptLocked ? `📌${vertexLabel(idx)}` : vertexLabel(idx);
    g.appendChild(svgEl('text', {
      x: s.x, y: s.y - (ptLocked ? 14 : 12), 'text-anchor': 'middle',
      fill: ptLocked ? (dark ? '#fca5a5' : '#b91c1c') : (isSel ? '#38bdf8' : (dark ? '#e2e8f0' : '#0f172a')),
      'font-size': 11.5, 'font-weight': '700', class: 'svg-text-halo',
      style: 'pointer-events:none;',
    }, labelTxt));

    el.layerVertices.appendChild(g);
  });
}

export function renderAll() {
  renderGrid();
  renderSections();
  renderWallsAndDraft();
  renderInternalMeasures();
  renderHelpers();
  renderAngles();
  renderWallLabels();
  renderVertices();
  updateLiveLengthBar();
  updateSelectionBars();
}
