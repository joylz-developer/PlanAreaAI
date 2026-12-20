import { SVG_NS } from '../constants.js';
import { GEO } from '../geometry/core.js';
import { state } from '../state.js';
import { worldToScreen } from './format.js';
import { edgePairKey } from './math.js';

// ==================== ВСПОМОГАТЕЛЬНЫЕ SVG ====================
export function svgEl(tag, attrs = {}, text = null) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    node.setAttribute(k, String(v));
  }
  if (text !== null) node.textContent = text;
  return node;
}

export function appendPillLabel(parent, x, y, text, opts = {}) {
  const {
    bg = '#0f172a', stroke = '#334155', color = '#f8fafc',
    fontSize = 11, padX = 6, h = 20, cls = '', strokeWidth = 1.2,
  } = opts;
  const g = svgEl('g', cls ? { class: cls } : {});
  const approxW = Math.max(26, text.length * (fontSize * 0.64) + padX * 2);
  g.appendChild(svgEl('rect', {
    x: x - approxW / 2, y: y - h / 2, width: approxW, height: h, rx: 6,
    fill: bg, stroke, 'stroke-width': strokeWidth,
  }));
  g.appendChild(svgEl('text', {
    x, y: y + fontSize * 0.35, 'text-anchor': 'middle',
    fill: color, 'font-size': fontSize, 'font-weight': '600',
    'font-family': 'JetBrains Mono, ui-monospace, monospace',
  }, text));
  parent.appendChild(g);
  return g;
}

export function getEdgeDegree(vIdx) {
  let d = 0;
  state.edges.forEach(([u, v]) => { if (u === vIdx || v === vIdx) d++; });
  return d;
}
export function isEdgeExists(u, v) {
  const k = edgePairKey(u, v);
  return state.edges.some(([a, b]) => edgePairKey(a, b) === k);
}
export function isPointInsideAnyOuterRoom(pt) {
  return state.computed.loops.some(l => !l.effectiveHole && GEO.pointInPolygon(pt, l.pts));
}
export function findEdgeNearScreen(sx, sy, maxPx = 12) {
  let best = -1, bestDist = maxPx;
  state.edges.forEach(([u, v], idx) => {
    const a = worldToScreen(state.points[u].x, state.points[u].y);
    const b = worldToScreen(state.points[v].x, state.points[v].y);
    const d = GEO.pointToSegDist({ x: sx, y: sy }, a, b).dist;
    if (d < bestDist) { bestDist = d; best = idx; }
  });
  return best;
}
export function findVertexNearScreen(sx, sy, maxPx = 14) {
  let best = -1, bestDist = maxPx;
  state.points.forEach((p, idx) => {
    const s = worldToScreen(p.x, p.y);
    const d = Math.hypot(s.x - sx, s.y - sy);
    if (d < bestDist) { bestDist = d; best = idx; }
  });
  return best;
}
export function getConnectedComponent(startIdx) {
  const comp = new Set([startIdx]);
  const q = [startIdx];
  while (q.length) {
    const cur = q.shift();
    state.edges.forEach(([u, v]) => {
      if (u === cur && !comp.has(v)) { comp.add(v); q.push(v); }
      if (v === cur && !comp.has(u)) { comp.add(u); q.push(u); }
    });
  }
  return comp;
}
