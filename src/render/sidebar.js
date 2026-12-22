import { HOLE_COLOR, SECTION_PALETTE } from '../constants.js';
import { pushHistory } from '../core/history.js';
import { recalcAndRender } from '../core/model.js';
import { resolveMeasurePoint } from '../core/snapping.js';
import { deleteVertex, dissolveVertex, removeEdgeAt, splitEdgeAt } from '../core/topology.js';
import { el } from '../dom.js';
import { GEO } from '../geometry/core.js';
import { renderAll, updateSectionHighlight } from './svgRenderer.js';
import { state } from '../state.js';
import { openBasePopover, openWallPopover } from '../ui/popovers.js';
import { syncToolbarUI } from '../ui/sync.js';
import { fmtAngle, fmtLen, fmtLenNum, worldToScreen } from '../utils/format.js';
import { getEffectiveEdgeLength, isAngleLocked, isEdgeFictActive, isEdgeLocked, isVertexLocked, toggleAngleLock, toggleEdgeLock, toggleVertexLock } from '../utils/locks.js';
import { edgePairKey, safeEvalMath, sanitizeCopyExpr, vertexLabel } from '../utils/math.js';
import { getEdgeDegree, isEdgeExists } from '../utils/svg.js';
import { copyText, showToast } from '../utils/ui.js';

// ==================== БОКОВАЯ ПАНЕЛЬ ====================
export function renderSidebar() {
  const c = state.computed;
  el.statArea.textContent = GEO.fmtDisp(c.totalArea, 3);
  el.statPerim.textContent = `${GEO.fmtDisp(c.perim, 3)} м`;

  if (c.holesArea > 0.0005) {
    el.statHolesSummary.textContent = `без вырезов: ${GEO.fmtDisp(c.grossArea, 3)} м² · вырезы: −${GEO.fmtDisp(c.holesArea, 3)} м²`;
    el.statHolesSummary.classList.remove('hidden');
  } else {
    el.statHolesSummary.classList.add('hidden');
  }

  const lockCount = state.lockedEdges.size + state.lockedAngles.size + state.lockedVertices.size;
  el.lockStatsPill.textContent = `Замки: ${lockCount}`;
  el.lockStatsPill.className = lockCount > 0
    ? 'inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300'
    : 'inline-block mt-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400';

  if (state.wastePct > 0 && c.totalArea > 0) {
    el.wasteLine.classList.remove('hidden');
    el.statAreaWaste.textContent = `${GEO.fmtDisp(c.totalArea * (1 + state.wastePct / 100), 3)} м² (+${state.wastePct}%)`;
  } else {
    el.wasteLine.classList.add('hidden');
  }

  // Проверка по формуле Бретшнейдера для четырёхугольной основной фигуры
  const mainLoop = c.loops.find(l => !l.effectiveHole);
  if (mainLoop && mainLoop.pts.length === 4) {
    const w = mainLoop.pts.map((p, i) => getEffectiveEdgeLength(p.vIdx, mainLoop.pts[(i + 1) % 4].vIdx, GEO.dist(p, mainLoop.pts[(i + 1) % 4])));
    const angs = mainLoop.angles;
    const s = 0.5 * (w[0] + w[1] + w[2] + w[3]);
    const cosHalf = Math.cos(((angs[0] + angs[2]) * 0.5 * Math.PI) / 180);
    const rad = (s - w[0]) * (s - w[1]) * (s - w[2]) * (s - w[3]) - w[0] * w[1] * w[2] * w[3] * cosHalf * cosHalf;
    if (rad >= 0) {
      el.bretschneiderBox.innerHTML = `<b>Проверка по Бретшнейдеру (4-угольник):</b> ${GEO.fmtDisp(Math.sqrt(rad), 3)} м²`;
      el.bretschneiderBox.classList.remove('hidden');
    } else {
      el.bretschneiderBox.classList.add('hidden');
    }
  } else {
    el.bretschneiderBox.classList.add('hidden');
  }

  if (state.closureMeta) {
    el.closureNoteBox.innerHTML = `<b>Ручные углы (${state.closureMeta.methodName}):</b> линейная невязка ${GEO.fmtDisp(state.closureMeta.linErr, 3)} м, угловая ${fmtAngle(state.closureMeta.angErr)}°.`;
    el.closureNoteBox.classList.remove('hidden');
  } else {
    el.closureNoteBox.classList.add('hidden');
  }

  // Карточка фиктивных размеров линий
  renderFictCard();

  // Карточка дополнительных замеров (диагонали / расстояния)
  renderExtraMeasuresCard();

  // Описание глобального режима разбиения
  const descMap = {
    auto: 'Режим «Авто»: разбивает фигуру на реальные прямоугольники, прямоугольные треугольники и трапеции.',
    triangles: 'Режим «Герон (Δ)»: умная триангуляция с приоритетом прямых углов и явными диагоналями.',
    trapezoids: 'Режим «Гаусс (±)»: метод шнурования полосами до базовой линии y₀ с выводом площади на каждой полосе.',
  };
  el.decompDesc.textContent = descMap[state.decompMode] || '';

  // Сводная плашка «Нужны замеры»
  const missingSegs = c.requiredSegs.filter(s => s.needsMeasure);
  if (missingSegs.length > 0) {
    el.requiredMeasuresBox.innerHTML = `
      <div class="text-[11px] font-bold text-amber-800 dark:text-amber-300 flex items-center gap-1">
        <span>⚠ Нужны замеры для расчёта (${missingSegs.length}):</span>
      </div>
      <div class="flex flex-wrap gap-1.5">
        ${missingSegs.map((ms, mi) => {
          const alt = (ms.kind === 'subWall' && ms.complementaryNames.length > 0) ? ` (или ${ms.complementaryNames.join(', ')})` : '';
          return `<button type="button" data-req-idx="${mi}" class="req-seg-chip px-2 py-1 rounded-lg bg-amber-200/80 dark:bg-amber-900/60 border border-amber-400/80 dark:border-amber-600 text-[10.5px] font-mono font-semibold text-amber-950 dark:text-amber-100">📏 ${ms.baseName}: ${fmtLen(ms.effectiveLen)}${alt}</button>`;
        }).join('')}
      </div>
    `;
    el.requiredMeasuresBox.classList.remove('hidden');
    el.requiredMeasuresBox.querySelectorAll('[data-req-idx]').forEach(btn => {
      btn.addEventListener('click', () => {
        const ms = missingSegs[Number(btn.dataset.reqIdx)];
        if (ms) {
          const sp = worldToScreen(0.5 * (ms.p1.x + ms.p2.x), 0.5 * (ms.p1.y + ms.p2.y));
          openBasePopover(ms, sp);
        }
      });
    });
  } else {
    el.requiredMeasuresBox.classList.add('hidden');
  }

  // Карточки фигур и участков
  el.sectionsList.innerHTML = '';
  if (c.loops.length === 0) {
    el.sectionsList.innerHTML = `<div class="text-center py-5 text-xs text-slate-400 dark:text-slate-500">Замкните фигуру из 3 и более прямых линий, чтобы увидеть разбиение и формулы.</div>`;
    el.totalFormulaBox.classList.add('hidden');
  } else {
    c.loops.forEach((loop, li) => {
      const names = loop.indices.map(vertexLabel).join('–');
      const wrap = document.createElement('div');
      wrap.className = 'space-y-1.5';

      // Заголовок фигуры с раздельным переключателем режима и кнопкой «− Вырез / + Прибавить»
      const header = document.createElement('div');
      header.className = 'space-y-1.5 pt-1';
      const holeBtnCls = loop.effectiveHole
        ? 'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-400/50'
        : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-400/50';
      header.innerHTML = `
        <div class="flex items-center justify-between gap-2 text-[11px]">
          <span class="font-bold text-slate-800 dark:text-slate-100 truncate">Фигура ${li + 1}${loop.effectiveHole ? ' · вырез' : ''} (${names})</span>
          <div class="flex items-center gap-1.5 shrink-0">
            ${c.loops.length > 1 ? `<button type="button" data-toggle-hole="${loop.id}" class="px-1.5 py-0.5 rounded-md border text-[10px] font-semibold ${holeBtnCls}">${loop.effectiveHole ? '− Вырез' : '+ Прибавить'}</button>` : ''}
            <span class="font-mono font-bold ${loop.effectiveHole ? 'text-rose-600 dark:text-rose-400' : 'text-emerald-600 dark:text-emerald-400'}">${loop.displayArea < 0 ? '−' : ''}${GEO.fmtDisp(Math.abs(loop.displayArea), 3)} м²</span>
          </div>
        </div>
        <div class="grid grid-cols-3 bg-slate-100 dark:bg-slate-800/80 p-0.5 rounded-lg border border-slate-200 dark:border-slate-700/70 gap-0.5">
          ${[['auto', 'Авто'], ['triangles', 'Герон (Δ)'], ['trapezoids', 'Гаусс (±)']].map(([mKey, mLbl]) => {
            const act = loop.decompMode === mKey;
            return `<button type="button" data-loop-mode="${loop.id}|${mKey}" class="py-1 rounded-md text-[10.5px] font-semibold transition-colors ${act ? 'bg-white dark:bg-slate-700 text-sky-600 dark:text-sky-300 shadow-sm' : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'}">${mLbl}</button>`;
          }).join('')}
        </div>
      `;
      wrap.appendChild(header);

      header.querySelectorAll('[data-toggle-hole]').forEach(btn => {
        btn.addEventListener('click', () => {
          state.loopHoleOverrides[loop.id] = !loop.effectiveHole;
          pushHistory();
          recalcAndRender();
        });
      });
      header.querySelectorAll('[data-loop-mode]').forEach(btn => {
        btn.addEventListener('click', () => {
          const [lid, mk] = btn.dataset.loopMode.split('|');
          state.loopDecompModes[lid] = mk;
          pushHistory();
          recalcAndRender();
        });
      });

      // Карточки участков внутри фигуры
      for (let sIdx = loop.secStart; sIdx < loop.secStart + loop.secCount; sIdx++) {
        const sec = c.sections[sIdx];
        const pal = sec.effectiveHole ? HOLE_COLOR : SECTION_PALETTE[sIdx % SECTION_PALETTE.length];
        const dotColor = state.theme === 'dark' ? pal.dark : pal.light;
        const areaDisp = sec.type === 'gauss'
          ? `${sec.signedContrib >= 0 ? '+' : '−'}${GEO.fmtDisp(Math.abs(sec.signedContrib), 3)} м²`
          : `${sec.effectiveHole ? '−' : ''}${GEO.fmtDisp(Math.abs(sec.area), 3)} м²`;
        const isExp = state.expandedSteps.has(sIdx);

        const card = document.createElement('div');
        card.setAttribute('data-sec-card', sIdx);
        card.className = 'rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700/80 p-2.5 space-y-1.5 transition-shadow';
        card.innerHTML = `
          <div class="flex items-center justify-between gap-2 text-xs">
            <span class="flex items-center gap-1.5 font-bold text-slate-800 dark:text-slate-100 truncate">
              <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${dotColor}"></span>
              <span class="truncate">${sIdx + 1}. ${sec.name}${sec.hasFict ? ' <span class="text-purple-500">~</span>' : ''}</span>
            </span>
            <span class="font-mono font-bold ${sec.effectiveHole ? 'text-rose-600 dark:text-rose-400' : 'text-sky-600 dark:text-sky-400'} shrink-0">${areaDisp}</span>
          </div>
          <button type="button" data-copy-formula="${sIdx}" class="formula-copy-btn w-full text-left flex items-start justify-between gap-2 px-2 py-1.5 rounded-lg bg-white dark:bg-slate-900/70 hover:bg-sky-50 dark:hover:bg-sky-950/40 border border-slate-200/80 dark:border-slate-700 hover:border-sky-400 dark:hover:border-sky-500" title="Нажмите, чтобы скопировать формулу БЕЗ результата">
            <span class="font-mono text-[11px] text-slate-700 dark:text-slate-200 break-words leading-snug">${sec.formulaSub}</span>
            <svg class="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg>
          </button>
          ${sec.steps && sec.steps.length ? `
            <div>
              <button type="button" data-toggle-steps="${sIdx}" class="text-[10.5px] font-medium text-slate-500 dark:text-slate-400 hover:text-sky-600 dark:hover:text-sky-400">
                ${isExp ? '▾' : '▸'} Этапы из входов (${sec.steps.length})
              </button>
              <ul class="${isExp ? '' : 'hidden'} mt-1 pl-2 space-y-0.5 text-[10.5px] font-mono text-slate-600 dark:text-slate-300 border-l-2 border-slate-300 dark:border-slate-600">
                ${sec.steps.map(st => `<li>${st}</li>`).join('')}
              </ul>
            </div>
          ` : ''}
          ${sec.manualBaseInfo ? `
            <button type="button" data-open-mb="${sIdx}" class="w-full flex items-center justify-between px-2 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800/80 text-[10.5px] text-sky-700 dark:text-sky-300 hover:brightness-105">
              <span class="font-mono">${sec.manualBaseInfo.hasManual ? '✓' : '↔'} ${sec.manualBaseInfo.baseName}: ${fmtLen(sec.manualBaseInfo.effectiveLen)} ${sec.manualBaseInfo.hasManual ? '(замер)' : '(из стен)'}</span>
              <span class="font-semibold">Замер на чертеже →</span>
            </button>
          ` : ''}
        `;

        card.addEventListener('pointerenter', () => { state.hoverSectionIdx = sIdx; updateSectionHighlight(); });
        card.addEventListener('pointerleave', () => { state.hoverSectionIdx = -1; updateSectionHighlight(); });
        card.querySelector('[data-copy-formula]').addEventListener('click', (e) => {
          e.stopPropagation();
          const clean = sanitizeCopyExpr(sec.copyExpr);
          const ev = safeEvalMath(clean);
          const note = Number.isFinite(ev) ? ` (даёт ${GEO.fmtDisp(ev, 3)} м²)` : '';
          copyText(clean, `Формула скопирована: ${clean}${note}`);
        });
        const stepBtn = card.querySelector('[data-toggle-steps]');
        if (stepBtn) {
          stepBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            if (state.expandedSteps.has(sIdx)) state.expandedSteps.delete(sIdx);
            else state.expandedSteps.add(sIdx);
            renderSidebar();
          });
        }
        const mbBtn = card.querySelector('[data-open-mb]');
        if (mbBtn) {
          mbBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const mb = sec.manualBaseInfo;
            const sp = worldToScreen(0.5 * (mb.p1.x + mb.p2.x), 0.5 * (mb.p1.y + mb.p2.y));
            openBasePopover(mb, sp);
          });
        }
        wrap.appendChild(card);
      }

      el.sectionsList.appendChild(wrap);
    });

    // Итоговая сумма (кликабельна для копирования только выражения без результата)
    const parts = c.sections.map((s, i) => {
      const v = Math.abs(s.type === 'gauss' ? s.signedContrib : s.area);
      const sign = (s.type === 'gauss' ? s.signedContrib < 0 : s.effectiveHole) ? '-' : '+';
      return { v, sign, i };
    });
    const dispSum = parts.map((p, i) => i === 0 ? `${p.sign === '-' ? '−' : ''}${GEO.fmtDisp(p.v, 3)}` : ` ${p.sign === '-' ? '−' : '+'} ${GEO.fmtDisp(p.v, 3)}`).join('');
    el.totalFormulaBox.innerHTML = `<span class="text-slate-400">Итого:</span> S = ${dispSum} = <b class="text-sky-600 dark:text-sky-400">${GEO.fmtDisp(c.totalArea, 3)} м²</b>`;
    el.totalFormulaBox.classList.remove('hidden');
  }

  // Список точек, стен и замков
  renderPointsWallsList();
}

export function renderFictCard() {
  el.fictEnabledToggle.checked = state.fictEnabled;
  const prevVal = state.selectedFictEdgeKey || el.fictWallSelect.value;
  el.fictWallSelect.innerHTML = '';
  state.edges.forEach(([u, v]) => {
    const k = edgePairKey(u, v);
    const len = GEO.dist(state.points[u], state.points[v]);
    const opt = document.createElement('option');
    opt.value = k;
    opt.textContent = `${vertexLabel(u)}–${vertexLabel(v)} (${fmtLen(len)})`;
    el.fictWallSelect.appendChild(opt);
  });
  if (prevVal && Array.from(el.fictWallSelect.options).some(o => o.value === prevVal)) {
    el.fictWallSelect.value = prevVal;
  }
  syncFictCardInput();

  // Список активных / заданных фиктивных линий
  const entries = Object.entries(state.fictEdges).filter(([k]) => {
    const [u, v] = k.split('_').map(Number);
    return isEdgeExists(u, v);
  });
  el.fictEdgesList.innerHTML = '';
  if (entries.length === 0) return;

  entries.forEach(([k, entry]) => {
    const [u, v] = k.split('_').map(Number);
    const geomL = GEO.dist(state.points[u], state.points[v]);
    const row = document.createElement('div');
    row.className = 'flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-purple-50 dark:bg-purple-950/35 border border-purple-200 dark:border-purple-800/70 text-[11px]';
    row.innerHTML = `
      <label class="flex items-center gap-1.5 cursor-pointer min-w-0">
        <input type="checkbox" ${entry.enabled ? 'checked' : ''} data-fict-chk="${k}" class="rounded accent-purple-600" />
        <span class="font-mono truncate ${entry.enabled ? 'text-purple-800 dark:text-purple-200 font-semibold' : 'text-slate-400 line-through'}">${vertexLabel(u)}–${vertexLabel(v)}: ~${fmtLen(entry.len)}</span>
        <span class="text-[10px] text-slate-400 hidden sm:inline">(${fmtLen(geomL)})</span>
      </label>
      <button type="button" data-fict-del="${k}" class="text-slate-400 hover:text-rose-500 px-1" title="Сбросить фиктивный размер">✕</button>
    `;
    row.querySelector('[data-fict-chk]').addEventListener('change', (e) => {
      state.fictEdges[k].enabled = e.target.checked;
      pushHistory();
      recalcAndRender();
    });
    row.querySelector('[data-fict-del]').addEventListener('click', () => {
      delete state.fictEdges[k];
      pushHistory();
      recalcAndRender();
    });
    el.fictEdgesList.appendChild(row);
  });

  const resetAllBtn = document.createElement('button');
  resetAllBtn.type = 'button';
  resetAllBtn.className = 'w-full text-[10.5px] font-medium text-purple-600 dark:text-purple-400 hover:underline pt-0.5';
  resetAllBtn.textContent = 'Сбросить все фиктивные значения';
  resetAllBtn.addEventListener('click', () => {
    state.fictEdges = {};
    pushHistory();
    recalcAndRender();
    showToast('Все фиктивные размеры сброшены');
  });
  el.fictEdgesList.appendChild(resetAllBtn);
}

export function syncFictCardSelection() {
  if (state.selectedFictEdgeKey && Array.from(el.fictWallSelect.options).some(o => o.value === state.selectedFictEdgeKey)) {
    el.fictWallSelect.value = state.selectedFictEdgeKey;
    syncFictCardInput();
  }
}

export function syncFictCardInput() {
  const k = el.fictWallSelect.value;
  if (!k) { el.fictLenInput.value = ''; return; }
  const entry = state.fictEdges[k];
  if (entry) {
    el.fictLenInput.value = fmtLenNum(entry.len);
  } else {
    const [u, v] = k.split('_').map(Number);
    if (state.points[u] && state.points[v]) {
      el.fictLenInput.value = fmtLenNum(GEO.dist(state.points[u], state.points[v]));
    }
  }
}

export function renderExtraMeasuresCard() {
  if (!el.extraMeasuresList) return;
  if (el.btnStartMeasureTool) {
    const active = state.mode === 'measure';
    el.btnStartMeasureTool.className = active
      ? 'w-full px-3 py-1.5 rounded-xl bg-emerald-700 ring-2 ring-emerald-400 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors'
      : 'w-full px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors';
    el.btnStartMeasureTool.lastElementChild.textContent = active ? 'Режим «Замер» активен' : 'Нанести замер на чертеже';
  }

  // Какие ключи реально участвуют в текущем разбиении и формулах
  const usedKeys = new Set();
  const usedCustomIds = new Set();
  state.computed.sections.forEach(sec => {
    if (sec.manualBaseInfo && sec.manualBaseInfo.hasManual) usedKeys.add(sec.manualBaseInfo.key);
    (sec.internalDiagInfos || []).forEach(si => {
      if (si && si.hasManual) usedKeys.add(si.key);
    });
    (sec.usedCustomMeasureIds || []).forEach(id => usedCustomIds.add(id));
  });

  const baseEntries = Object.entries(state.manualBases || {}).filter(([, val]) => Number.isFinite(val) && val > 0.001);
  const customEntries = (state.customMeasures || []).filter(cm => cm && Number.isFinite(cm.len) && cm.len > 0.001);
  el.extraMeasuresList.innerHTML = '';
  if (baseEntries.length === 0 && customEntries.length === 0) return;

  baseEntries.forEach(([k, val]) => {
    let label = k;
    let geomL = null;
    let p1 = null, p2 = null;
    const mp = /^pair_(\d+)_(\d+)$/.exec(k);
    if (mp) {
      const u = Number(mp[1]), v = Number(mp[2]);
      if (!state.points[u] || !state.points[v]) return;
      p1 = state.points[u]; p2 = state.points[v];
      label = `${vertexLabel(Math.min(u, v))}${vertexLabel(Math.max(u, v))}`;
      geomL = GEO.dist(p1, p2);
    } else {
      const req = state.computed.requiredSegs.find(s => s.key === k);
      if (req) { label = req.baseName; geomL = req.geomLen; p1 = req.p1; p2 = req.p2; }
    }
    const isUsed = usedKeys.has(k);
    const diffMm = geomL !== null ? Math.round((val - geomL) * 1000) : null;
    const diffHint = (diffMm !== null && Math.abs(diffMm) >= 2) ? ` (${diffMm > 0 ? '+' : ''}${diffMm} мм)` : '';
    const row = document.createElement('div');
    row.className = 'flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800/70 text-[11px]';
    row.innerHTML = `
      <button type="button" data-extra-edit="${k}" class="flex items-center gap-1.5 min-w-0 text-left hover:underline">
        <span class="font-mono font-semibold text-emerald-800 dark:text-emerald-200 truncate">✓ ${label}: ${fmtLen(val)}</span>
        <span class="text-[10px] px-1.5 py-0.5 rounded-full shrink-0 ${isUsed ? 'bg-emerald-200/80 dark:bg-emerald-900/70 text-emerald-900 dark:text-emerald-200' : 'bg-slate-200/80 dark:bg-slate-800 text-slate-500 dark:text-slate-400'}">${isUsed ? 'в расчёте' : 'доп.'}</span>
        ${diffHint ? `<span class="text-[10px] text-slate-400 hidden sm:inline shrink-0">${diffHint}</span>` : ''}
      </button>
      <button type="button" data-extra-del="${k}" class="text-slate-400 hover:text-rose-500 px-1 shrink-0" title="Удалить замер">✕</button>
    `;
    row.querySelector('[data-extra-edit]').addEventListener('click', () => {
      if (p1 && p2) {
        openBasePopover({
          key: k, baseName: label, kind: 'triDiag', p1, p2,
          geomLen: geomL || val, derivedLen: geomL || val,
          hasManual: true, manualVal: val, effectiveLen: val, method: 'manual',
        }, worldToScreen(0.5 * (p1.x + p2.x), 0.5 * (p1.y + p2.y)));
      }
    });
    row.querySelector('[data-extra-del]').addEventListener('click', () => {
      delete state.manualBases[k];
      pushHistory();
      recalcAndRender();
    });
    el.extraMeasuresList.appendChild(row);
  });

  customEntries.forEach(cm => {
    const p1 = resolveMeasurePoint(cm.ref1, cm.p1);
    const p2 = resolveMeasurePoint(cm.ref2, cm.p2);
    const geomL = GEO.dist(p1, p2);
    const isUsed = usedCustomIds.has(cm.id);
    const diffMm = Math.round((cm.len - geomL) * 1000);
    const diffHint = Math.abs(diffMm) >= 2 ? ` (${diffMm > 0 ? '+' : ''}${diffMm} мм)` : '';
    const row = document.createElement('div');
    row.className = 'flex items-center justify-between gap-2 px-2 py-1 rounded-lg bg-emerald-50 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800/70 text-[11px]';
    row.innerHTML = `
      <button type="button" data-cm-edit="${cm.id}" class="flex items-center gap-1.5 min-w-0 text-left hover:underline">
        <span class="font-mono font-semibold text-emerald-800 dark:text-emerald-200 truncate">✓ ${cm.label}: ${fmtLen(cm.len)}</span>
        <span class="text-[10px] px-1.5 py-0.5 rounded-full shrink-0 ${isUsed ? 'bg-emerald-200/80 dark:bg-emerald-900/70 text-emerald-900 dark:text-emerald-200' : 'bg-slate-200/80 dark:bg-slate-800 text-slate-500 dark:text-slate-400'}">${isUsed ? 'в расчёте' : 'доп.'}</span>
        ${diffHint ? `<span class="text-[10px] text-slate-400 hidden sm:inline shrink-0">${diffHint}</span>` : ''}
      </button>
      <button type="button" data-cm-del="${cm.id}" class="text-slate-400 hover:text-rose-500 px-1 shrink-0" title="Удалить замер">✕</button>
    `;
    row.querySelector('[data-cm-edit]').addEventListener('click', () => {
      openBasePopover({
        key: cm.id, baseName: cm.label, kind: 'customMeasure',
        customId: cm.id, p1, p2, perp: !!cm.perp,
        geomLen: geomL, derivedLen: geomL,
        hasManual: true, manualVal: cm.len, effectiveLen: cm.len, method: 'manual',
        ref1: cm.ref1, ref2: cm.ref2,
      }, worldToScreen(0.5 * (p1.x + p2.x), 0.5 * (p1.y + p2.y)));
    });
    row.querySelector('[data-cm-del]').addEventListener('click', () => {
      state.customMeasures = (state.customMeasures || []).filter(x => x.id !== cm.id);
      pushHistory();
      recalcAndRender();
    });
    el.extraMeasuresList.appendChild(row);
  });

  if (baseEntries.length + customEntries.length > 1) {
    const resetAllBtn = document.createElement('button');
    resetAllBtn.type = 'button';
    resetAllBtn.className = 'w-full text-[10.5px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline pt-0.5';
    resetAllBtn.textContent = 'Сбросить все доп. замеры';
    resetAllBtn.addEventListener('click', () => {
      state.manualBases = {};
      state.customMeasures = [];
      pushHistory();
      recalcAndRender();
      showToast('Все дополнительные замеры сброшены');
    });
    el.extraMeasuresList.appendChild(resetAllBtn);
  }
}

export function renderPointsWallsList() {
  let html = '';
  if (state.points.length > 0) {
    html += `<div class="space-y-1"><p class="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Точки (${state.points.length})</p>`;
    state.points.forEach((p, i) => {
      const deg = getEdgeDegree(i);
      const angL = isAngleLocked(i);
      const ptL = isVertexLocked(i);
      html += `
        <div class="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg ${ptL ? 'bg-rose-50/80 dark:bg-rose-950/30 border-rose-200 dark:border-rose-800/70' : 'bg-slate-50 dark:bg-slate-800/50 border-slate-200/70 dark:border-slate-700/60'} border text-[11px]">
          <span class="font-mono font-semibold ${ptL ? 'text-rose-700 dark:text-rose-300' : 'text-slate-800 dark:text-slate-100'}">${ptL ? '📌 ' : ''}${vertexLabel(i)} <span class="font-normal text-slate-400">(${GEO.fmtDisp(p.x, 3)}; ${GEO.fmtDisp(p.y, 3)})</span></span>
          <div class="flex items-center gap-0.5 shrink-0">
            <button type="button" data-pt-start="${i}" class="p-1 rounded hover:bg-sky-100 dark:hover:bg-sky-900/50 text-sky-600 dark:text-sky-400" title="Начать линию от ${vertexLabel(i)}">↗</button>
            <button type="button" data-pt-pin="${i}" class="p-1 rounded hover:bg-rose-100 dark:hover:bg-rose-900/40 ${ptL ? 'opacity-100' : 'opacity-45 hover:opacity-100'}" title="${ptL ? 'Открепить точку' : 'Закрепить точку (неподвижная)'}">📌</button>
            <button type="button" data-pt-lock="${i}" class="p-1 rounded hover:bg-amber-100 dark:hover:bg-amber-900/40" title="Закрепить угол">${angL ? '🔒' : '🔓'}</button>
            ${deg === 2 ? `<button type="button" data-pt-dissolve="${i}" class="p-1 rounded hover:bg-amber-100 dark:hover:bg-amber-900/40 text-amber-600 dark:text-amber-400" title="Растворить точку (слить линии)">⇄</button>` : ''}
            <button type="button" data-pt-del="${i}" class="p-1 rounded hover:bg-rose-100 dark:hover:bg-rose-950/60 text-slate-400 hover:text-rose-500" title="Удалить точку">✕</button>
          </div>
        </div>
      `;
    });
    html += `</div>`;
  }

  if (state.edges.length > 0) {
    html += `<div class="space-y-1"><p class="text-[10px] font-semibold uppercase tracking-wider text-slate-400">Стены (${state.edges.length})</p>`;
    state.edges.forEach(([u, v], i) => {
      const gLen = GEO.dist(state.points[u], state.points[v]);
      const eLen = getEffectiveEdgeLength(u, v, gLen);
      const locked = isEdgeLocked(u, v);
      const fict = isEdgeFictActive(u, v);
      html += `
        <div class="flex items-center justify-between gap-1.5 px-2 py-1 rounded-lg bg-slate-50 dark:bg-slate-800/50 border border-slate-200/70 dark:border-slate-700/60 text-[11px]">
          <button type="button" data-edge-edit="${i}" class="font-mono text-left truncate hover:text-sky-600 dark:hover:text-sky-400 ${fict ? 'text-purple-600 dark:text-purple-300 font-semibold' : 'text-slate-800 dark:text-slate-100'}">${vertexLabel(u)}–${vertexLabel(v)}: ${fict ? '~' : ''}${fmtLen(eLen)}</button>
          <div class="flex items-center gap-0.5 shrink-0">
            <button type="button" data-edge-lock="${i}" class="p-1 rounded hover:bg-amber-100 dark:hover:bg-amber-900/40" title="Закрепить длину">${locked ? '🔒' : '🔓'}</button>
            <button type="button" data-edge-split="${i}" class="p-1 rounded hover:bg-sky-100 dark:hover:bg-sky-900/40 text-sky-600 dark:text-sky-400" title="Разбить пополам">÷</button>
            <button type="button" data-edge-del="${i}" class="p-1 rounded hover:bg-rose-100 dark:hover:bg-rose-950/60 text-slate-400 hover:text-rose-500" title="Удалить линию">✕</button>
          </div>
        </div>
      `;
    });
    html += `</div>`;
  }

  if (!html) html = `<p class="text-xs text-slate-400 text-center py-2">Нажмите на холст в режиме «Линия» или «Точки».</p>`;
  el.pointsWallsList.innerHTML = html;

  el.pointsWallsList.querySelectorAll('[data-pt-start]').forEach(b => b.addEventListener('click', () => {
    state.mode = 'draw';
    state.activeVertexIdx = Number(b.dataset.ptStart);
    state.draftLenStr = '';
    syncToolbarUI();
    renderAll();
  }));
  el.pointsWallsList.querySelectorAll('[data-pt-pin]').forEach(b => b.addEventListener('click', () => toggleVertexLock(Number(b.dataset.ptPin))));
  el.pointsWallsList.querySelectorAll('[data-pt-lock]').forEach(b => b.addEventListener('click', () => toggleAngleLock(Number(b.dataset.ptLock))));
  el.pointsWallsList.querySelectorAll('[data-pt-dissolve]').forEach(b => b.addEventListener('click', () => dissolveVertex(Number(b.dataset.ptDissolve))));
  el.pointsWallsList.querySelectorAll('[data-pt-del]').forEach(b => b.addEventListener('click', () => deleteVertex(Number(b.dataset.ptDel))));
  el.pointsWallsList.querySelectorAll('[data-edge-edit]').forEach(b => b.addEventListener('click', () => {
    const ei = Number(b.dataset.edgeEdit);
    const [u, v] = state.edges[ei];
    const sp = worldToScreen(0.5 * (state.points[u].x + state.points[v].x), 0.5 * (state.points[u].y + state.points[v].y));
    openWallPopover(ei, sp);
  }));
  el.pointsWallsList.querySelectorAll('[data-edge-lock]').forEach(b => b.addEventListener('click', () => {
    const [u, v] = state.edges[Number(b.dataset.edgeLock)];
    toggleEdgeLock(u, v);
  }));
  el.pointsWallsList.querySelectorAll('[data-edge-split]').forEach(b => b.addEventListener('click', () => {
    const ei = Number(b.dataset.edgeSplit);
    const [u, v] = state.edges[ei];
    splitEdgeAt(ei, { x: 0.5 * (state.points[u].x + state.points[v].x), y: 0.5 * (state.points[u].y + state.points[v].y) });
    pushHistory();
    recalcAndRender();
  }));
  el.pointsWallsList.querySelectorAll('[data-edge-del]').forEach(b => b.addEventListener('click', () => {
    removeEdgeAt(Number(b.dataset.edgeDel));
    pushHistory();
    recalcAndRender();
  }));
}
