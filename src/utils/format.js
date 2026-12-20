import { el } from '../dom.js';
import { GEO } from '../geometry/core.js';
import { state } from '../state.js';
import { parseNum } from './math.js';

// ==================== УТИЛИТЫ ЕДИНИЦ, КООРДИНАТ, ФИКТИВА И ЗАМКОВ ====================
export function unitFactor() {
  return state.unit === 'mm' ? 1000 : (state.unit === 'cm' ? 100 : 1);
}
export function unitStr() {
  return state.unit === 'mm' ? 'мм' : (state.unit === 'cm' ? 'см' : 'м');
}
export function parseUnitToMeters(str) {
  const v = parseNum(str);
  return Number.isFinite(v) ? v / unitFactor() : NaN;
}
export function fmtLenNum(mVal) {
  const v = mVal * unitFactor();
  if (state.unit === 'mm') return GEO.fmtDisp(Math.round(v * 10) / 10, 1);
  if (state.unit === 'cm') return GEO.fmtDisp(v, 1);
  return GEO.fmtDisp(v, 3);
}
export function fmtLen(mVal) {
  return `${fmtLenNum(mVal)} ${unitStr()}`;
}
export function fmtAngle(deg) {
  const step = state.angleStep || 1;
  const snapped = Math.round(deg / step) * step;
  const dec = step >= 1 ? 0 : (step >= 0.1 ? 1 : (step >= 0.01 ? 2 : 3));
  return GEO.fmtDisp(snapped, dec);
}
export function getSvgSize() {
  const r = el.canvasContainer.getBoundingClientRect();
  return { w: Math.max(1, r.width), h: Math.max(1, r.height) };
}
export function worldToScreen(wx, wy) {
  const { w, h } = getSvgSize();
  return {
    x: w * 0.5 + (wx - state.view.cx) * state.view.zoom,
    y: h * 0.5 - (wy - state.view.cy) * state.view.zoom,
  };
}
export function screenToWorld(sx, sy) {
  const { w, h } = getSvgSize();
  return {
    x: state.view.cx + (sx - w * 0.5) / state.view.zoom,
    y: state.view.cy - (sy - h * 0.5) / state.view.zoom,
  };
}
export function getLocalScreen(e) {
  const r = el.planSvg.getBoundingClientRect();
  return { x: e.clientX - r.left, y: e.clientY - r.top };
}
