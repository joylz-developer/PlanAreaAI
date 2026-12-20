import { el } from '../dom.js';
import { GEO } from '../geometry/core.js';
import { state } from '../state.js';
import { fmtAngle } from '../utils/format.js';
import { getEffectiveEdgeLength } from '../utils/locks.js';
import { parseNum, vertexLabel } from '../utils/math.js';
import { svgEl } from '../utils/svg.js';

// ==================== МОДАЛЬНОЕ ОКНО «УГЛЫ ВРУЧНУЮ» ====================
export const maState = { unit: 'm', rows: [] };

export function openManualAnglesModal() {
  const mainLoop = state.computed.loops[0];
  maState.rows = [];
  if (mainLoop && mainLoop.pts.length >= 3) {
    for (let i = 0; i < mainLoop.pts.length; i++) {
      const p = mainLoop.pts[i], q = mainLoop.pts[(i + 1) % mainLoop.pts.length];
      maState.rows.push({
        label: `${vertexLabel(p.vIdx)}–${vertexLabel(q.vIdx)}`,
        angleLabel: vertexLabel(q.vIdx),
        lenM: getEffectiveEdgeLength(p.vIdx, q.vIdx, GEO.dist(p, q)),
        angDeg: mainLoop.angles[(i + 1) % mainLoop.pts.length],
      });
    }
  } else {
    maState.rows = [
      { label: 'A–B', angleLabel: 'B', lenM: 5, angDeg: 90 },
      { label: 'B–C', angleLabel: 'C', lenM: 3.5, angDeg: 90 },
      { label: 'C–D', angleLabel: 'D', lenM: 5, angDeg: 90 },
      { label: 'D–A', angleLabel: 'A', lenM: 3.5, angDeg: 90 },
    ];
  }
  renderManualAnglesTable();
  el.manualAnglesModal.classList.remove('hidden');
  renderManualPreviewOnly();
}

export function renderManualAnglesTable() {
  const fac = maState.unit === 'cm' ? 100 : 1;
  el.maUnitLabel.textContent = maState.unit === 'cm' ? 'см' : 'м';
  document.querySelectorAll('.ma-unit-btn').forEach(b => {
    const act = b.dataset.maUnit === maState.unit;
    b.className = `ma-unit-btn px-2 py-1 rounded-lg border text-xs font-semibold ${act ? 'bg-amber-500 text-white border-amber-500' : 'bg-slate-100 dark:bg-slate-800 border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300'}`;
  });
  el.maTableBody.innerHTML = maState.rows.map((r, i) => `
    <tr>
      <td class="px-2.5 py-1.5 font-mono font-bold text-slate-700 dark:text-slate-200">${r.label}</td>
      <td class="px-2.5 py-1.5"><input data-ma-len="${i}" type="text" inputmode="decimal" value="${GEO.fmtDisp(r.lenM * fac, maState.unit === 'cm' ? 1 : 3)}" class="w-24 px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-xs" /></td>
      <td class="px-2.5 py-1.5"><input data-ma-ang="${i}" type="text" inputmode="decimal" value="${fmtAngle(r.angDeg)}" class="w-20 px-2 py-1 rounded-lg bg-slate-100 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 font-mono text-xs" /> <span class="text-[10px] text-slate-400">∠${r.angleLabel}</span></td>
    </tr>
  `).join('');

  el.maTableBody.querySelectorAll('[data-ma-len]').forEach(inp => {
    inp.addEventListener('input', () => {
      const v = parseNum(inp.value);
      if (Number.isFinite(v) && v > 0) maState.rows[Number(inp.dataset.maLen)].lenM = v / fac;
      renderManualPreviewOnly();
    });
  });
  el.maTableBody.querySelectorAll('[data-ma-ang]').forEach(inp => {
    inp.addEventListener('input', () => {
      const v = parseNum(inp.value);
      if (Number.isFinite(v) && v > 0 && v < 360) maState.rows[Number(inp.dataset.maAng)].angDeg = v;
      renderManualPreviewOnly();
    });
  });
}

export function solveManualPolygon() {
  const n = maState.rows.length;
  if (n < 3) return null;
  const expectedSum = (n - 2) * 180;
  const actualSum = maState.rows.reduce((s, r) => s + r.angDeg, 0);
  const angErr = actualSum - expectedSum;
  const method = (document.querySelector('input[name="maMethod"]:checked') || {}).value || 'bowditch';

  // Распределяем угловую невязку (кроме open)
  const adjAngs = maState.rows.map(r => method === 'open' ? r.angDeg : (r.angDeg - angErr / n));

  // Трассировка ломаной
  const ptsOpen = [{ x: 0, y: 0 }];
  let heading = 0; // рад
  for (let i = 0; i < n; i++) {
    const last = ptsOpen[ptsOpen.length - 1];
    const l = Math.max(0.01, maState.rows[i].lenM);
    ptsOpen.push({ x: last.x + l * Math.cos(heading), y: last.y + l * Math.sin(heading) });
    heading += ((180 - adjAngs[i]) * Math.PI) / 180;
  }
  const endPt = ptsOpen[ptsOpen.length - 1];
  const dx = endPt.x, dy = endPt.y;
  const linErr = Math.hypot(dx, dy);
  const perim = maState.rows.reduce((s, r) => s + Math.max(0.01, r.lenM), 0);

  let finalPts = [];
  if (method === 'open') {
    finalPts = ptsOpen;
  } else if (method === 'closeLast') {
    finalPts = ptsOpen.slice(0, n);
  } else {
    // Метод Баудича
    let cum = 0;
    finalPts.push({ x: 0, y: 0 });
    for (let i = 1; i < n; i++) {
      cum += Math.max(0.01, maState.rows[i - 1].lenM);
      const frac = cum / perim;
      finalPts.push({ x: ptsOpen[i].x - dx * frac, y: ptsOpen[i].y - dy * frac });
    }
  }
  return { ptsOpen, finalPts, linErr, angErr, perim, area: Math.abs(GEO.signedArea(finalPts.slice(0, n))), method };
}

export function renderManualPreviewOnly() {
  const res = solveManualPolygon();
  if (!res) return;
  const all = [...res.ptsOpen, ...res.finalPts];
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  all.forEach(p => { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); });
  const w = 320, h = 210, pad = 26;
  const scale = Math.min((w - pad * 2) / Math.max(0.1, maxX - minX), (h - pad * 2) / Math.max(0.1, maxY - minY));
  const map = (p) => ({
    x: w * 0.5 + (p.x - 0.5 * (minX + maxX)) * scale,
    y: h * 0.5 - (p.y - 0.5 * (minY + maxY)) * scale,
  });

  el.maPreviewSvg.setAttribute('viewBox', `0 0 ${w} ${h}`);
  el.maPreviewSvg.innerHTML = '';

  // Исходная незамкнутая ломаная (красный пунктир)
  const openStr = res.ptsOpen.map(p => { const m = map(p); return `${m.x.toFixed(1)},${m.y.toFixed(1)}`; }).join(' ');
  el.maPreviewSvg.appendChild(svgEl('polyline', { points: openStr, fill: 'none', stroke: '#f43f5e', 'stroke-width': 1.8, 'stroke-dasharray': '4 3' }));

  // Скомпенсированный контур
  const finStr = res.finalPts.map(p => { const m = map(p); return `${m.x.toFixed(1)},${m.y.toFixed(1)}`; }).join(' ');
  if (res.method === 'open') {
    el.maPreviewSvg.appendChild(svgEl('polyline', { points: finStr, fill: 'none', stroke: '#38bdf8', 'stroke-width': 2.5 }));
  } else {
    el.maPreviewSvg.appendChild(svgEl('polygon', { points: finStr, fill: 'rgba(56,189,248,0.18)', stroke: '#38bdf8', 'stroke-width': 2.5 }));
  }
  res.finalPts.slice(0, maState.rows.length).forEach((p, i) => {
    const m = map(p);
    el.maPreviewSvg.appendChild(svgEl('circle', { cx: m.x, cy: m.y, r: 3.5, fill: '#f59e0b' }));
    el.maPreviewSvg.appendChild(svgEl('text', { x: m.x + 5, y: m.y - 5, fill: state.theme === 'dark' ? '#e2e8f0' : '#0f172a', 'font-size': 10, 'font-weight': '700' }, vertexLabel(i)));
  });

  const methodNames = { bowditch: 'Баудича', closeLast: 'Замыкание последней', open: 'Разрыв' };
  el.maStatsBox.innerHTML = `
    <div class="flex justify-between"><span class="text-slate-500 dark:text-slate-400">Линейная невязка:</span><span class="font-mono font-bold ${res.linErr > 0.05 ? 'text-rose-500' : 'text-emerald-500'}">${GEO.fmtDisp(res.linErr, 3)} м (${GEO.fmtDisp(res.linErr * 1000, 0)} мм)</span></div>
    <div class="flex justify-between"><span class="text-slate-500 dark:text-slate-400">Угловая невязка:</span><span class="font-mono font-bold ${Math.abs(res.angErr) > 2 ? 'text-rose-500' : 'text-amber-500'}">${res.angErr >= 0 ? '+' : ''}${fmtAngle(res.angErr)}°</span></div>
    <div class="flex justify-between"><span class="text-slate-500 dark:text-slate-400">Ожидаемая площадь:</span><span class="font-mono font-bold text-sky-600 dark:text-sky-400">${GEO.fmtDisp(res.area, 3)} м²</span></div>
    <div class="flex justify-between"><span class="text-slate-500 dark:text-slate-400">Метод:</span><span class="font-semibold">${methodNames[res.method]}</span></div>
  `;
}
