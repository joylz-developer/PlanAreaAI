import { computeModel } from '../core/model.js';
import { planWallEdit } from '../core/wallEdit.js';
import { el } from '../dom.js';
import { GEO } from '../geometry/core.js';
import { syncFictCardSelection } from '../render/sidebar.js';
import { renderWallsAndDraft } from '../render/svgRenderer.js';
import { state } from '../state.js';
import { fmtLen, fmtLenNum, getSvgSize, parseUnitToMeters, unitStr } from '../utils/format.js';
import { getEdgeFictEntry, isEdgeLocked } from '../utils/locks.js';
import { edgePairKey, vertexLabel } from '../utils/math.js';

// ==================== ПОПАПЫ РЕДАКТИРОВАНИЯ ====================
export function openWallPopover(edgeIdx, anchorScreen) {
  if (edgeIdx < 0 || edgeIdx >= state.edges.length) return;
  closeBasePopover();
  state.wallEditIdx = edgeIdx;
  const [u, v] = state.edges[edgeIdx];
  state.selectedFictEdgeKey = edgePairKey(u, v);
  const geomLen = GEO.dist(state.points[u], state.points[v]);

  el.wpTitle.textContent = `Стена ${vertexLabel(u)}–${vertexLabel(v)}`;
  el.wpUnitLabel.textContent = unitStr();
  el.wpInput.value = fmtLenNum(geomLen);
  el.wpDirU.textContent = `← к ${vertexLabel(u)}`;
  el.wpDirV.textContent = `к ${vertexLabel(v)} →`;
  el.wpDetachMode.checked = false;

  const locked = isEdgeLocked(u, v);
  el.wpLockBtn.textContent = locked ? '🔒' : '🔓';
  el.wpUnlockNote.classList.toggle('hidden', !locked);

  const fe = getEdgeFictEntry(u, v);
  el.wpFictToggle.checked = !!fe;
  el.wpFictWrap.classList.toggle('hidden', !fe);
  el.wpFictInput.value = fe ? fmtLenNum(fe.len) : fmtLenNum(geomLen);

  syncWallDirButtons();
  positionPopover(el.wallPopover, anchorScreen, 296, 360);
  el.wallPopover.classList.remove('hidden');
  updateWallPopoverPreview();
  syncFictCardSelection();
  setTimeout(() => { el.wpInput.focus(); el.wpInput.select(); }, 30);
}

export function closeWallPopover() {
  el.wallPopover.classList.add('hidden');
  state.wallEditIdx = -1;
  state.wallEditPreview = null;
  renderWallsAndDraft();
}

export function syncWallDirButtons() {
  const act = 'bg-sky-500 text-white border-sky-500';
  const idle = 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-700 hover:bg-slate-200 dark:hover:bg-slate-700';
  [el.wpDirU, el.wpDirBoth, el.wpDirV].forEach(btn => {
    btn.className = `px-2 py-1.5 rounded-lg border text-[11px] font-medium transition-colors ${btn.dataset.dir === state.wallEditDir ? act : idle}`;
  });
}

export function updateWallPopoverPreview() {
  if (state.wallEditIdx < 0) return;
  const newM = parseUnitToMeters(el.wpInput.value);
  if (!Number.isFinite(newM) || newM <= 0.0005) {
    state.wallEditPreview = null;
    el.wpFeedback.classList.add('hidden');
    el.wpNormalActions.classList.remove('hidden');
    el.wpConflictActions.classList.add('hidden');
    renderWallsAndDraft();
    return;
  }
  const plan = planWallEdit(state.wallEditIdx, newM, state.wallEditDir, el.wpDetachMode.checked);
  state.wallEditPreview = plan;
  if (!plan) return;

  if (plan.isConflict) {
    el.wpFeedback.className = 'rounded-xl px-2.5 py-1.5 text-[11px] leading-snug bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-800 text-rose-700 dark:text-rose-300';
    el.wpFeedback.innerHTML = '<b>⚠ Конфликт / разрыв:</b><br>' + plan.violations.map(v => `• ${v}`).join('<br>');
    el.wpFeedback.classList.remove('hidden');
    el.wpNormalActions.classList.add('hidden');
    el.wpConflictActions.classList.remove('hidden');
    el.wpForceApply.classList.toggle('hidden', plan.isHardBreak);
  } else {
    el.wpFeedback.className = 'rounded-xl px-2.5 py-1.5 text-[11px] leading-snug bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300';
    el.wpFeedback.textContent = `✓ Предпросмотр готов: новая длина ${fmtLen(newM)}`;
    el.wpFeedback.classList.remove('hidden');
    el.wpNormalActions.classList.remove('hidden');
    el.wpConflictActions.classList.add('hidden');
  }
  renderWallsAndDraft();
}

export function openBasePopover(mb, anchorScreen) {
  closeWallPopover();
  state.baseEditInfo = mb;
  el.bpUnit.textContent = unitStr();
  if (mb.kind === 'sliceLine') {
    el.bpTitle.textContent = (mb.method === 'pythagoras' || mb.method === 'cosines')
      ? `Линия разбиения ${mb.baseName} (расчётная)`
      : `Линия разбиения ${mb.baseName} (обяз. замер)`;
    const pendingNote = (mb.pendingDeps && mb.pendingDeps.length)
      ? ` (уточнится после замера ${mb.pendingDeps.join(', ')})`
      : '';
    el.bpSourceNote.textContent = (mb.method === 'pythagoras' || mb.method === 'cosines')
      ? `Вычислено: ${mb.formulaSym} = ${fmtLen(mb.derivedLen)}${pendingNote}. Если измерили рулеткой — введите ниже:`
      : `По координатам чертежа: ${fmtLen(mb.geomLen)}. Без этого замера нельзя посчитать все участки. Введите замер рулеткой:`;
  } else if (mb.kind === 'subWall') {
    el.bpTitle.textContent = `Отрезок стены ${mb.baseName}`;
    const alt = mb.complementaryNames && mb.complementaryNames.length ? ` (или введите ${mb.complementaryNames.join(', ')})` : '';
    el.bpSourceNote.textContent = mb.method === 'wallComplement'
      ? `Вычислено из стены ${mb.parentWallLabel}: ${mb.formulaSub}. Можно переопределить ручным замером:`
      : `Часть стены ${mb.parentWallLabel} (${fmtLen(mb.parentWallLen)}). Замерьте рулеткой${alt}:`;
  } else if (mb.kind === 'triDiag') {
    el.bpTitle.textContent = `Диагональ ${mb.baseName}`;
    el.bpSourceNote.textContent = (mb.method === 'pythagoras' || mb.method === 'cosines')
      ? `Вычислено: ${mb.formulaSym} = ${fmtLen(mb.derivedLen)}. При желании введите фактический замер рулеткой:`
      : `Внутренняя диагональ (по чертежу ${fmtLen(mb.geomLen)}). Введите замер рулеткой:`;
  } else if (mb.kind === 'customMeasure') {
    el.bpTitle.textContent = `Замер ${mb.baseName}`;
    el.bpSourceNote.textContent = `По чертежу: ${fmtLen(mb.geomLen)}${mb.perp ? ' (перпендикуляр ⊥)' : ''}. Подтвердите или введите фактический замер рулеткой:`;
  } else {
    el.bpTitle.textContent = `Основание ${mb.baseName}`;
    el.bpSourceNote.textContent = `Расчётное значение ${mb.derivedLabel}: ${fmtLen(mb.derivedLen)}. Введите фактический замер рулеткой:`;
  }
  const curVal = mb.hasManual ? mb.manualVal : mb.effectiveLen;
  el.bpInput.value = fmtLenNum(curVal);
  el.bpReset.classList.toggle('hidden', !mb.hasManual);
  positionPopover(el.basePopover, anchorScreen, 286, 260);
  el.basePopover.classList.remove('hidden');
  updateBasePopoverPreview();
  setTimeout(() => { el.bpInput.focus(); el.bpInput.select(); }, 30);
}

export function closeBasePopover() {
  el.basePopover.classList.add('hidden');
  state.baseEditInfo = null;
}

export function updateBasePopoverPreview() {
  const mb = state.baseEditInfo;
  if (!mb) return;
  const valM = parseUnitToMeters(el.bpInput.value);
  if (!Number.isFinite(valM) || valM <= 0.001) {
    el.bpPreview.textContent = 'Введите положительную длину.';
    return;
  }
  const refLen = mb.derivedLen !== undefined ? mb.derivedLen : mb.geomLen;
  if (!mb.hasManual && Math.abs(valM - refLen) < 0.0008) {
    el.bpPreview.textContent = `Совпадает с расчётным (${fmtLen(refLen)}) — формула не изменится.`;
    return;
  }
  let sim;
  if (mb.kind === 'customMeasure') {
    const id = mb.customId || mb.key;
    const entry = {
      id, label: mb.baseName, len: valM, perp: !!mb.perp,
      ref1: mb.ref1 || null, ref2: mb.ref2 || null,
      p1: { x: mb.p1.x, y: mb.p1.y }, p2: { x: mb.p2.x, y: mb.p2.y },
    };
    const nextCM = (state.customMeasures || []).filter(x => x.id !== id).concat(entry);
    sim = computeModel(state.manualBases, nextCM);
  } else {
    const testMB = { ...state.manualBases, [mb.key]: valM };
    sim = computeModel(testMB);
  }
  const diff = sim.totalArea - state.computed.totalArea;
  el.bpPreview.innerHTML = `<b>Живой пересчёт площади:</b><br>${GEO.fmtDisp(state.computed.totalArea, 3)} → <b>${GEO.fmtDisp(sim.totalArea, 3)} м²</b> (${diff >= 0 ? '+' : '−'}${GEO.fmtDisp(Math.abs(diff), 3)} м²)`;
}

export function positionPopover(pop, screenPt, popW, popH) {
  const { w, h } = getSvgSize();
  const left = Math.max(10, Math.min(w - popW - 10, screenPt.x + 14));
  const top = Math.max(10, Math.min(h - popH - 10, screenPt.y - 20));
  pop.style.left = `${left}px`;
  pop.style.top = `${top}px`;
}
