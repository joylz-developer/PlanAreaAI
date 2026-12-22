import { applyTheme, clearExtraMeasuresOnGeometryChange, fitView, pushHistory, restoreHistory, saveLocal } from '../core/history.js';
import { computeModel, recalcAndRender } from '../core/model.js';
import { getDraftTargetPoint, getMeasureSnapPoint } from '../core/snapping.js';
import { deleteSelected, dissolveVertex, mergeVertices, removeEdgeAt, splitEdgeAt } from '../core/topology.js';
import { applyTrim, computeTrimHover } from '../core/trim.js';
import { applyBrokenWallPlan, applyWallLengthChange } from '../core/wallEdit.js';
import { el } from '../dom.js';
import { GEO } from '../geometry/core.js';
import { makePreset } from '../presets.js';
import { renderSidebar, syncFictCardInput, syncFictCardSelection } from '../render/sidebar.js';
import { renderAll, renderVertices, renderWallsAndDraft } from '../render/svgRenderer.js';
import { hideSectionTooltip } from '../render/tooltip.js';
import { history, state } from '../state.js';
import { openContextMenu } from './contextMenu.js';
import { maState, openManualAnglesModal, renderManualAnglesTable, renderManualPreviewOnly, solveManualPolygon } from './manualAngles.js';
import { closeBasePopover, closeWallPopover, openBasePopover, openWallPopover, syncWallDirButtons, updateBasePopoverPreview, updateWallPopoverPreview } from './popovers.js';
import { commitTransformOp, startTransformOp, syncToolbarUI, updateSelectionBars } from './sync.js';
import { fmtLen, getLocalScreen, parseUnitToMeters, screenToWorld, worldToScreen } from '../utils/format.js';
import { clearAllLocks, createLockedDragSnapshot, isEdgeLocked, isVertexLocked, solveLockedEdgesDrag, toggleEdgeLock } from '../utils/locks.js';
import { edgePairKey, safeEvalMath, sanitizeCopyExpr, vertexLabel } from '../utils/math.js';
import { findEdgeNearScreen, findVertexNearScreen, getEdgeDegree, isEdgeExists } from '../utils/svg.js';
import { copyText, showToast } from '../utils/ui.js';

let isDraggingVertex = false;
let dragVertexIdx = -1;
let dragMoved = false;
let dragClearedMeasures = false;
let dragLockedSnapshot = null;
let isPanning = false;
let panStart = { x: 0, y: 0, cx: 0, cy: 0 };
let rmbDownPos = null;
let spaceHeld = false;


export function bindEvents() {
  // Переключение темы
  el.btnThemeToggle.addEventListener('click', () => {
    state.theme = state.theme === 'dark' ? 'light' : 'dark';
    applyTheme();
    recalcAndRender();
    saveLocal();
  });

  // Режимы инструментов
  document.querySelectorAll('.mode-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.mode = btn.dataset.mode;
      state.panMode = false;
      state.draftLenStr = '';
      if (state.mode !== 'draw') state.activeVertexIdx = -1;
      else if (state.computed.loops.length > 0 && state.edges.length > 0) state.activeVertexIdx = -1;
      if (state.mode !== 'connect') state.connectStartIdx = -1;
      if (state.mode !== 'measure') { state.measureStart = null; state.measureHover = null; }
      else { state.hoverSectionIdx = -1; state.lockedSectionIdx = -1; hideSectionTooltip(); }
      state.hoverTrimInfo = null;
      closeWallPopover();
      syncToolbarUI();
      renderAll();
    });
  });

  // Глобальный выбор разбиения
  document.querySelectorAll('.decomp-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      state.decompMode = btn.dataset.decomp;
      state.loopDecompModes = {};
      pushHistory();
      recalcAndRender();
    });
  });

  // Undo / Redo / Clear / Presets
  el.btnUndo.addEventListener('click', () => {
    if (history.idx > 0) { history.idx--; restoreHistory(history.stack[history.idx]); }
  });
  el.btnRedo.addEventListener('click', () => {
    if (history.idx < history.stack.length - 1) { history.idx++; restoreHistory(history.stack[history.idx]); }
  });
  el.btnClear.addEventListener('click', () => {
    state.points = [];
    state.edges = [];
    state.lockedEdges.clear();
    state.lockedAngles.clear();
    state.lockedVertices.clear();
    state.fictEdges = {};
    state.manualBases = {};
    state.customMeasures = [];
    state.loopDecompModes = {};
    state.loopHoleOverrides = {};
    state.selectedVertices.clear();
    state.selectedEdges.clear();
    state.activeVertexIdx = -1;
    state.connectStartIdx = -1;
    state.measureStart = null;
    state.measureHover = null;
    state.closureMeta = null;
    closeWallPopover();
    closeBasePopover();
    pushHistory();
    recalcAndRender();
    showToast('Холст очищен');
  });
  el.presetSelect.addEventListener('change', () => {
    const key = el.presetSelect.value;
    if (!key) return;
    const p = makePreset(key);
    state.points = p.points;
    state.edges = p.edges;
    state.lockedEdges.clear();
    state.lockedAngles.clear();
    state.lockedVertices.clear();
    state.fictEdges = {};
    state.manualBases = {};
    state.customMeasures = [];
    state.loopDecompModes = {};
    state.loopHoleOverrides = {};
    state.selectedVertices.clear();
    state.selectedEdges.clear();
    state.activeVertexIdx = -1;
    state.connectStartIdx = -1;
    state.measureStart = null;
    state.measureHover = null;
    state.closureMeta = null;
    el.presetSelect.value = '';
    fitView();
    pushHistory();
    recalcAndRender();
  });

  // Зум / FIT / Pan
  el.btnZoomIn.addEventListener('click', () => { state.view.zoom = Math.min(120000, state.view.zoom * 1.3); renderAll(); });
  el.btnZoomOut.addEventListener('click', () => { state.view.zoom = Math.max(10, state.view.zoom / 1.3); renderAll(); });
  el.btnZoomFit.addEventListener('click', () => { fitView(); renderAll(); });
  el.btnPanMode.addEventListener('click', () => { state.panMode = !state.panMode; syncToolbarUI(); });

  // Нижняя панель: сетка, единицы, точность углов, привязки
  el.gridStepSelect.addEventListener('change', () => { state.gridStep = Number(el.gridStepSelect.value); saveLocal(); renderAll(); });
  el.angleStepSelect.addEventListener('change', () => { state.angleStep = Number(el.angleStepSelect.value); saveLocal(); recalcAndRender(); });
  el.btnUnitToggle.addEventListener('click', () => {
    state.unit = state.unit === 'm' ? 'cm' : (state.unit === 'cm' ? 'mm' : 'm');
    saveLocal(); recalcAndRender();
  });
  el.btnSnapToggle.addEventListener('click', () => { state.snapGrid = !state.snapGrid; saveLocal(); syncToolbarUI(); });
  el.btnOrthoToggle.addEventListener('click', () => { state.snapOrtho = !state.snapOrtho; saveLocal(); syncToolbarUI(); });
  el.btnTrackToggle.addEventListener('click', () => { state.snapTrack = !state.snapTrack; saveLocal(); syncToolbarUI(); renderAll(); });
  el.btnAnglesToggle.addEventListener('click', () => { state.showAngles = !state.showAngles; saveLocal(); syncToolbarUI(); renderAll(); });
  el.btnLabelsToggle.addEventListener('click', () => { state.showLabels = !state.showLabels; saveLocal(); syncToolbarUI(); renderAll(); });

  // Живой ввод длины с панели
  el.btnDetachVertex.addEventListener('click', () => { state.activeVertexIdx = -1; state.draftLenStr = ''; syncToolbarUI(); renderAll(); });
  el.liveLengthInput.addEventListener('input', () => { state.draftLenStr = el.liveLengthInput.value; renderWallsAndDraft(); });
  el.liveLengthInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commitTypedDraftSegment(); }
    if (e.key === 'Escape') { e.preventDefault(); state.draftLenStr = ''; el.liveLengthInput.value = ''; el.liveLengthInput.blur(); renderWallsAndDraft(); }
  });
  el.btnApplyLiveLen.addEventListener('click', () => commitTypedDraftSegment());

  // Быстрые замки
  el.btnLockAll90.addEventListener('click', () => {
    let added = 0;
    state.computed.loops.forEach(l => {
      l.pts.forEach((p, i) => {
        if (p.vIdx >= 0 && Math.abs(l.angles[i] - 90) < 0.8) { state.lockedAngles.add(p.vIdx); added++; }
      });
    });
    pushHistory(); recalcAndRender();
    showToast(added > 0 ? `🔒 Закреплено прямых углов: ${added}` : 'Прямых углов (90°) не найдено');
  });
  el.btnLockAllEdges.addEventListener('click', () => {
    state.edges.forEach(([u, v]) => state.lockedEdges.add(edgePairKey(u, v)));
    pushHistory(); recalcAndRender();
    showToast(`🔒 Закреплено стен: ${state.edges.length}`);
  });
  el.btnUnlockAll.addEventListener('click', clearAllLocks);

  // Запас и отчёт
  el.wasteSelect.addEventListener('change', () => { state.wastePct = Number(el.wasteSelect.value) || 0; saveLocal(); renderSidebar(); });
  el.btnCopyReport.addEventListener('click', () => {
    const c = state.computed;
    const lines = [`ПланПлощадь — Отчёт расчёта`, `Общая площадь: ${GEO.fmtDisp(c.totalArea, 3)} м²`];
    if (c.holesArea > 0.0005) lines.push(`Без вырезов: ${GEO.fmtDisp(c.grossArea, 3)} м² · Вырезы: −${GEO.fmtDisp(c.holesArea, 3)} м²`);
    lines.push(`Периметр: ${GEO.fmtDisp(c.perim, 3)} м`);
    if (state.wastePct > 0) lines.push(`С запасом +${state.wastePct}%: ${GEO.fmtDisp(c.totalArea * (1 + state.wastePct / 100), 3)} м²`);
    lines.push('', 'Разбиение и формулы:');
    c.sections.forEach((s, i) => {
      lines.push(`${i + 1}. ${s.name}: ${s.formulaSub}`);
      (s.steps || []).forEach(st => lines.push(`   • ${st}`));
    });
    copyText(lines.join('\n'), 'Полный отчёт скопирован');
  });

  // Итоговая формула (клик — копирование без результата)
  el.totalFormulaBox.addEventListener('click', () => {
    const expr = state.computed.sections.map(s => {
      const clean = sanitizeCopyExpr(s.copyExpr);
      return clean.startsWith('-') ? clean : `+ (${clean})`;
    }).join(' ').replace(/^\+\s*/, '');
    const clean = sanitizeCopyExpr(expr);
    const ev = safeEvalMath(clean);
    copyText(clean, `Итоговая формула скопирована (даёт ${GEO.fmtDisp(ev, 3)} м²)`);
  });

  // Фиктивные размеры линий
  el.fictEnabledToggle.addEventListener('change', () => { state.fictEnabled = el.fictEnabledToggle.checked; pushHistory(); recalcAndRender(); });
  el.fictWallSelect.addEventListener('change', () => { state.selectedFictEdgeKey = el.fictWallSelect.value; syncFictCardInput(); });
  el.btnFictSet.addEventListener('click', () => {
    const k = el.fictWallSelect.value;
    const valM = parseUnitToMeters(el.fictLenInput.value);
    if (!k || !Number.isFinite(valM) || valM <= 0.0005) { showToast('Введите корректную положительную длину'); return; }
    state.fictEdges[k] = { len: valM, enabled: true };
    state.fictEnabled = true;
    pushHistory(); recalcAndRender();
    const [u, v] = k.split('_').map(Number);
    showToast(`~ Задан фиктивный размер ${vertexLabel(u)}–${vertexLabel(v)} = ${fmtLen(valM)}`);
  });
  el.fictLenInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); el.btnFictSet.click(); } });

  // Запуск интерактивного инструмента «Замер» из карточки дополнительных замеров
  if (el.btnStartMeasureTool) {
    el.btnStartMeasureTool.addEventListener('click', () => {
      state.mode = 'measure';
      state.panMode = false;
      state.activeVertexIdx = -1;
      state.connectStartIdx = -1;
      state.measureStart = null;
      state.measureHover = null;
      state.hoverSectionIdx = -1;
      state.lockedSectionIdx = -1;
      hideSectionTooltip();
      closeWallPopover();
      syncToolbarUI();
      renderAll();
      showToast('Режим «Замер»: кликните по первой точке или линии');
    });
  }

  // Выделение AutoCAD: Stretch / Move / Dissolve / Delete
  el.btnStretchSel.addEventListener('click', () => startTransformOp('stretch'));
  el.btnMoveSel.addEventListener('click', () => startTransformOp('move'));
  if (el.btnPinSel) {
    el.btnPinSel.addEventListener('click', () => {
      const verts = Array.from(state.selectedVertices);
      if (verts.length === 0) return;
      const allPinned = verts.every(v => isVertexLocked(v));
      if (allPinned) {
        verts.forEach(v => state.lockedVertices.delete(v));
        showToast(verts.length === 1 ? `Точка ${vertexLabel(verts[0])} откреплена` : `Откреплено точек: ${verts.length}`);
      } else {
        verts.forEach(v => state.lockedVertices.add(v));
        showToast(verts.length === 1 ? `📌 Точка ${vertexLabel(verts[0])} закреплена` : `📌 Закреплено точек: ${verts.length}`);
      }
      pushHistory();
      recalcAndRender();
    });
  }
  el.btnDissolveSel.addEventListener('click', () => {
    const list = Array.from(state.selectedVertices).filter(v => getEdgeDegree(v) === 2);
    if (list.length > 0) dissolveVertex(list[0]);
  });
  el.btnDeleteSel.addEventListener('click', deleteSelected);
  el.btnClearSel.addEventListener('click', () => { state.selectedVertices.clear(); state.selectedEdges.clear(); renderAll(); });

  const updateTfFromInputs = () => {
    if (!state.transformOp) return;
    const dx = parseUnitToMeters(el.tfDxInput.value);
    const dy = parseUnitToMeters(el.tfDyInput.value);
    state.transformOp.dx = Number.isFinite(dx) ? dx : 0;
    state.transformOp.dy = Number.isFinite(dy) ? dy : 0;
    renderWallsAndDraft();
  };
  el.tfDxInput.addEventListener('input', updateTfFromInputs);
  el.tfDyInput.addEventListener('input', updateTfFromInputs);
  el.btnTfApply.addEventListener('click', commitTransformOp);
  el.btnTfCancel.addEventListener('click', () => { state.transformOp = null; updateSelectionBars(); renderWallsAndDraft(); });
  el.tfWholeShape.addEventListener('change', () => {
    if (state.transformOp && state.transformOp.kind === 'move') startTransformOp('move');
  });

  // Редактор стены Popover
  el.wpClose.addEventListener('click', closeWallPopover);
  el.wpInput.addEventListener('input', updateWallPopoverPreview);
  el.wpInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && state.wallEditPreview && !state.wallEditPreview.isConflict) applyWallLengthChange(state.wallEditPreview);
    if (e.key === 'Escape') closeWallPopover();
  });
  [el.wpDirU, el.wpDirBoth, el.wpDirV].forEach(b => b.addEventListener('click', () => {
    state.wallEditDir = b.dataset.dir; syncWallDirButtons(); updateWallPopoverPreview();
  }));
  el.wpDetachMode.addEventListener('change', updateWallPopoverPreview);
  el.wpApply.addEventListener('click', () => { if (state.wallEditPreview) applyWallLengthChange(state.wallEditPreview); });
  el.wpBreakApply.addEventListener('click', () => { if (state.wallEditPreview) applyBrokenWallPlan(state.wallEditPreview); });
  el.wpForceApply.addEventListener('click', () => { if (state.wallEditPreview) applyWallLengthChange(state.wallEditPreview); });
  el.wpLockBtn.addEventListener('click', () => {
    if (state.wallEditIdx < 0) return;
    const [u, v] = state.edges[state.wallEditIdx];
    toggleEdgeLock(u, v);
    const locked = isEdgeLocked(u, v);
    el.wpLockBtn.textContent = locked ? '🔒' : '🔓';
    el.wpUnlockNote.classList.toggle('hidden', !locked);
  });
  el.wpUnlockBtn.addEventListener('click', () => el.wpLockBtn.click());
  el.wpFictToggle.addEventListener('change', () => {
    el.wpFictWrap.classList.toggle('hidden', !el.wpFictToggle.checked);
    if (!el.wpFictToggle.checked && state.wallEditIdx >= 0) {
      const [u, v] = state.edges[state.wallEditIdx];
      delete state.fictEdges[edgePairKey(u, v)];
      pushHistory(); recalcAndRender();
    }
  });
  el.wpFictApply.addEventListener('click', () => {
    if (state.wallEditIdx < 0) return;
    const [u, v] = state.edges[state.wallEditIdx];
    const valM = parseUnitToMeters(el.wpFictInput.value);
    if (!Number.isFinite(valM) || valM <= 0.0005) return;
    state.fictEdges[edgePairKey(u, v)] = { len: valM, enabled: true };
    state.fictEnabled = true;
    pushHistory(); recalcAndRender();
    showToast(`~ Фиктивный размер ${vertexLabel(u)}–${vertexLabel(v)} = ${fmtLen(valM)}`);
  });
  el.wpFictReset.addEventListener('click', () => {
    if (state.wallEditIdx < 0) return;
    const [u, v] = state.edges[state.wallEditIdx];
    delete state.fictEdges[edgePairKey(u, v)];
    el.wpFictToggle.checked = false;
    el.wpFictWrap.classList.add('hidden');
    pushHistory(); recalcAndRender();
  });
  el.wpSplitWall.addEventListener('click', () => {
    if (state.wallEditIdx < 0) return;
    const [u, v] = state.edges[state.wallEditIdx];
    splitEdgeAt(state.wallEditIdx, { x: 0.5 * (state.points[u].x + state.points[v].x), y: 0.5 * (state.points[u].y + state.points[v].y) });
    closeWallPopover(); pushHistory(); recalcAndRender();
  });
  el.wpDeleteWall.addEventListener('click', () => {
    if (state.wallEditIdx < 0) return;
    removeEdgeAt(state.wallEditIdx); closeWallPopover(); pushHistory(); recalcAndRender();
  });
  el.wpOpenAngles.addEventListener('click', () => { closeWallPopover(); openManualAnglesModal(); });

  // Редактор замеров (GD / FT₁ / T₁E / DT₁ / IK)
  el.bpClose.addEventListener('click', closeBasePopover);
  el.bpInput.addEventListener('input', updateBasePopoverPreview);
  el.bpInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') el.bpApply.click();
    if (e.key === 'Escape') closeBasePopover();
  });
  el.bpApply.addEventListener('click', () => {
    const mb = state.baseEditInfo;
    if (!mb) return;
    const valM = parseUnitToMeters(el.bpInput.value);
    if (!Number.isFinite(valM) || valM <= 0.001) { showToast('Введите положительное значение'); return; }
    if (mb.kind === 'customMeasure') {
      const id = mb.customId || `cm_${Date.now()}_${Math.floor(Math.random() * 1000)}`;
      const existingIdx = state.customMeasures.findIndex(x => x.id === id);
      const entry = {
        id,
        label: mb.baseName,
        len: valM,
        perp: !!mb.perp,
        ref1: mb.ref1 || null,
        ref2: mb.ref2 || null,
        p1: { x: mb.p1.x, y: mb.p1.y },
        p2: { x: mb.p2.x, y: mb.p2.y },
      };
      if (existingIdx >= 0) state.customMeasures[existingIdx] = entry;
      else state.customMeasures.push(entry);
    } else {
      state.manualBases[mb.key] = valM;
    }
    closeBasePopover(); pushHistory(); recalcAndRender();
    showToast(`✓ Замер ${mb.baseName} = ${fmtLen(valM)} применён`);
  });
  el.bpReset.addEventListener('click', () => {
    const mb = state.baseEditInfo;
    if (!mb) return;
    if (mb.kind === 'customMeasure') {
      state.customMeasures = state.customMeasures.filter(x => x.id !== mb.customId);
    } else {
      delete state.manualBases[mb.key];
    }
    closeBasePopover(); pushHistory(); recalcAndRender();
    showToast(`Замер ${mb.baseName} сброшен к расчётному`);
  });

  // Модальное окно «Углы вручную»
  el.btnManualAngles.addEventListener('click', openManualAnglesModal);
  el.maClose.addEventListener('click', () => el.manualAnglesModal.classList.add('hidden'));
  el.maCancel.addEventListener('click', () => el.manualAnglesModal.classList.add('hidden'));
  el.maResetFromCanvas.addEventListener('click', openManualAnglesModal);
  document.querySelectorAll('.ma-unit-btn').forEach(b => b.addEventListener('click', () => { maState.unit = b.dataset.maUnit; renderManualAnglesTable(); }));
  document.querySelectorAll('input[name="maMethod"]').forEach(r => r.addEventListener('change', renderManualPreviewOnly));
  el.maApply.addEventListener('click', () => {
    const res = solveManualPolygon();
    if (!res) return;
    const n = maState.rows.length;
    state.points = res.finalPts.map(p => ({ x: p.x, y: p.y }));
    state.edges = [];
    const edgeCnt = res.method === 'open' ? res.finalPts.length - 1 : n;
    for (let i = 0; i < edgeCnt; i++) {
      state.edges.push([i, (i + 1) % res.finalPts.length]);
    }
    state.lockedEdges.clear();
    state.lockedAngles.clear();
    state.lockedVertices.clear();
    state.fictEdges = {};
    state.manualBases = {};
    state.customMeasures = [];
    state.measureStart = null;
    state.measureHover = null;
    const methodNames = { bowditch: 'Баудича', closeLast: 'Замыкание последней', open: 'Разрыв' };
    state.closureMeta = { linErr: res.linErr, angErr: res.angErr, methodName: methodNames[res.method] };
    el.manualAnglesModal.classList.add('hidden');
    fitView(); pushHistory(); recalcAndRender();
    showToast(`Применён расчёт с ручными углами (${methodNames[res.method]})`);
  });

  // Закрытие контекстного меню
  window.addEventListener('pointerdown', (e) => {
    if (!el.ctxMenu.contains(e.target)) el.ctxMenu.classList.add('hidden');
  });

  // Интерактивность SVG
  el.planSvg.addEventListener('contextmenu', (e) => e.preventDefault());

  el.planSvg.addEventListener('wheel', (e) => {
    e.preventDefault();
    const local = getLocalScreen(e);
    const before = screenToWorld(local.x, local.y);
    const factor = e.deltaY < 0 ? 1.18 : 1 / 1.18;
    state.view.zoom = Math.max(10, Math.min(120000, state.view.zoom * factor));
    const after = screenToWorld(local.x, local.y);
    state.view.cx += before.x - after.x;
    state.view.cy += before.y - after.y;
    renderAll();
  }, { passive: false });

  el.planSvg.addEventListener('pointerdown', (e) => {
    el.ctxMenu.classList.add('hidden');
    const local = getLocalScreen(e);
    const mw = screenToWorld(local.x, local.y);
    state.mouseWorld = mw;
    state.mouseInside = true;

    // Правая кнопка: короткий клик — меню, удержание и перетаскивание — панорама
    if (e.button === 2) {
      rmbDownPos = { x: e.clientX, y: e.clientY, sx: local.x, sy: local.y };
      isPanning = true;
      panStart = { x: e.clientX, y: e.clientY, cx: state.view.cx, cy: state.view.cy };
      return;
    }
    // СКМ, Space+ЛКМ или кнопка Панорамы
    if (e.button === 1 || spaceHeld || state.panMode) {
      isPanning = true;
      panStart = { x: e.clientX, y: e.clientY, cx: state.view.cx, cy: state.view.cy };
      return;
    }
    if (e.button !== 0) return;

    // Интерактивный drag в активной команде Stretch / Move
    if (state.transformOp) {
      state.transformOp.dragging = true;
      state.transformOp.dragStartWorld = mw;
      state.transformOp.dragStartDx = state.transformOp.dx;
      state.transformOp.dragStartDy = state.transformOp.dy;
      return;
    }

    // Режим «Обрезать»
    if (state.mode === 'trim') {
      const info = computeTrimHover(local.x, local.y);
      if (info) applyTrim(info);
      return;
    }

    // Режим «Линия»
    if (state.mode === 'draw') {
      const tgt = getDraftTargetPoint(mw);
      if (state.activeVertexIdx < 0) {
        if (tgt.closeToIdx >= 0) {
          state.activeVertexIdx = tgt.closeToIdx;
          state.draftLenStr = '';
          syncToolbarUI(); renderAll();
          return;
        }
        const ni = state.points.length;
        state.points.push({ x: tgt.pt.x, y: tgt.pt.y });
        state.activeVertexIdx = ni;
        state.draftLenStr = '';
        pushHistory(); syncToolbarUI(); recalcAndRender();
        return;
      }
      // Создаём отрезок до цели
      placeDraftSegmentTo(tgt);
      return;
    }

    // Режим «Точки»
    if (state.mode === 'points') {
      const eIdx = findEdgeNearScreen(local.x, local.y, 12);
      if (eIdx >= 0) {
        const [u, v] = state.edges[eIdx];
        const pr = GEO.projectOntoLine(mw, state.points[u], state.points[v]);
        splitEdgeAt(eIdx, { x: pr.x, y: pr.y });
        pushHistory(); recalcAndRender();
        showToast('Стена разбита новой точкой');
      } else {
        const pt = state.snapGrid ? { x: Math.round(mw.x / state.gridStep) * state.gridStep, y: Math.round(mw.y / state.gridStep) * state.gridStep } : mw;
        state.points.push(pt);
        pushHistory(); recalcAndRender();
        showToast(`Точка ${vertexLabel(state.points.length - 1)} добавлена`);
      }
      return;
    }

    // Режим «Соединить»
    if (state.mode === 'connect') {
      const vIdx = findVertexNearScreen(local.x, local.y, 16);
      if (vIdx < 0) return;
      if (state.connectStartIdx < 0) {
        state.connectStartIdx = vIdx;
        renderAll();
      } else if (state.connectStartIdx === vIdx) {
        state.connectStartIdx = -1;
        renderAll();
      } else {
        if (!isEdgeExists(state.connectStartIdx, vIdx)) {
          state.edges.push([state.connectStartIdx, vIdx]);
          state.closureMeta = null;
          const cleared = clearExtraMeasuresOnGeometryChange();
          pushHistory();
          showToast(cleared
            ? `Соединено: ${vertexLabel(state.connectStartIdx)}–${vertexLabel(vIdx)} · доп. замеры сброшены`
            : `Соединено: ${vertexLabel(state.connectStartIdx)}–${vertexLabel(vIdx)}`);
        }
        state.connectStartIdx = -1;
        recalcAndRender();
      }
      return;
    }

    // Режим «Замер» (нанесение дополнительных замеров с привязкой к точкам и линиям)
    if (state.mode === 'measure') {
      const snap = getMeasureSnapPoint(local, mw, state.measureStart);
      if (!snap) {
        showToast('Наведите на точку, середину или линию существующего чертежа');
        return;
      }
      if (!state.measureStart) {
        state.measureStart = snap;
        state.measureHover = snap;
        syncToolbarUI();
        renderWallsAndDraft();
        return;
      }
      const start = state.measureStart;
      const distM = GEO.dist(start, snap);
      if (distM < 0.005) {
        state.measureStart = null;
        syncToolbarUI();
        renderWallsAndDraft();
        return;
      }
      const midScreen = worldToScreen(0.5 * (start.x + snap.x), 0.5 * (start.y + snap.y));
      state.measureStart = null;
      state.measureHover = null;
      syncToolbarUI();

      // 1) Две существующие вершины
      if (start.vIdx >= 0 && snap.vIdx >= 0) {
        const u = Math.min(start.vIdx, snap.vIdx), v = Math.max(start.vIdx, snap.vIdx);
        const existingEdge = state.edges.findIndex(([a, b]) => Math.min(a, b) === u && Math.max(a, b) === v);
        if (existingEdge >= 0) {
          openWallPopover(existingEdge, midScreen);
          renderAll();
          return;
        }
        const key = `pair_${u}_${v}`;
        const cur = state.manualBases[key];
        const hasManual = Number.isFinite(cur) && cur > 0.001;
        openBasePopover({
          key, baseName: `${vertexLabel(u)}${vertexLabel(v)}`, kind: 'triDiag',
          p1: state.points[u], p2: state.points[v],
          geomLen: distM, derivedLen: distM,
          hasManual, manualVal: hasManual ? cur : null,
          effectiveLen: hasManual ? cur : distM,
          method: hasManual ? 'manual' : 'needMeasure',
        }, midScreen);
        renderAll();
        return;
      }

      // 2) Совпадение с существующим обязательным / расчётным сегментом (например, FT₁, DT₁, T₁E)
      const ptMatch = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 0.025;
      const matchedReq = (state.computed.requiredSegs || []).find(seg =>
        (ptMatch(start, seg.p1) && ptMatch(snap, seg.p2)) || (ptMatch(start, seg.p2) && ptMatch(snap, seg.p1))
      );
      if (matchedReq) {
        openBasePopover(matchedReq, midScreen);
        renderAll();
        return;
      }

      // 3) Совпадение с внутренним основанием трапеции (например, DG)
      const matchedBase = (state.computed.sections || []).map(s => s.manualBaseInfo).find(mb =>
        mb && ((ptMatch(start, mb.p1) && ptMatch(snap, mb.p2)) || (ptMatch(start, mb.p2) && ptMatch(snap, mb.p1)))
      );
      if (matchedBase) {
        openBasePopover(matchedBase, midScreen);
        renderAll();
        return;
      }

      // 4) Произвольный замер с привязкой к стене / перпендикуляру ⊥
      const isPerp = !!(start.perp || snap.perp);
      const label = snap.perp
        ? `${start.label}→${snap.label}`
        : (start.perp ? `${snap.label}→${start.label}` : `${start.label}–${snap.label}`);
      openBasePopover({
        key: `cm_${Date.now()}`,
        baseName: label,
        kind: 'customMeasure',
        p1: { x: start.x, y: start.y },
        p2: { x: snap.x, y: snap.y },
        perp: isPerp,
        ref1: start.ref,
        ref2: snap.ref,
        geomLen: distM,
        derivedLen: distM,
        hasManual: false,
        manualVal: null,
        effectiveLen: distM,
        method: 'needMeasure',
      }, midScreen);
      renderAll();
      return;
    }

    // Режим «Редактор»
    const vHit = findVertexNearScreen(local.x, local.y, 13);
    if (vHit >= 0) {
      if (e.ctrlKey || e.shiftKey) {
        if (state.selectedVertices.has(vHit)) state.selectedVertices.delete(vHit);
        else state.selectedVertices.add(vHit);
        renderAll();
        return;
      }
      if (isVertexLocked(vHit)) {
        state.selectedEdges.clear();
        state.selectedVertices.clear();
        state.selectedVertices.add(vHit);
        renderAll();
        showToast(`📌 Точка ${vertexLabel(vHit)} закреплена — нажмите «Открепить», чтобы двигать`);
        return;
      }
      isDraggingVertex = true;
      dragVertexIdx = vHit;
      dragMoved = false;
      dragClearedMeasures = false;
      dragLockedSnapshot = createLockedDragSnapshot(vHit);
      el.planSvg.setPointerCapture(e.pointerId);
      return;
    }
    const eHit = findEdgeNearScreen(local.x, local.y, 9);
    if (eHit >= 0) {
      const [u, v] = state.edges[eHit];
      if (e.ctrlKey || e.shiftKey) {
        if (state.selectedEdges.has(eHit)) state.selectedEdges.delete(eHit);
        else state.selectedEdges.add(eHit);
      } else {
        state.selectedVertices.clear();
        state.selectedEdges.clear();
        state.selectedEdges.add(eHit);
      }
      state.selectedFictEdgeKey = edgePairKey(u, v);
      syncFictCardSelection();
      renderAll();
      return;
    }

    // Иначе начинаем выделение рамкой AutoCAD (Window/Crossing)
    state.lockedSectionIdx = -1;
    hideSectionTooltip();
    closeWallPopover();
    closeBasePopover();
    if (!e.ctrlKey && !e.shiftKey) {
      state.selectedVertices.clear();
      state.selectedEdges.clear();
    }
    state.selBox = { startScreen: local, currScreen: local };
    renderAll();
  });

  el.planSvg.addEventListener('pointermove', (e) => {
    const local = getLocalScreen(e);
    const mw = screenToWorld(local.x, local.y);
    state.mouseWorld = mw;
    state.mouseInside = true;
    if (el.coordReadout) el.coordReadout.textContent = `X: ${GEO.fmtDisp(mw.x, 3)}  Y: ${GEO.fmtDisp(mw.y, 3)}`;

    if (isPanning) {
      const dx = e.clientX - panStart.x, dy = e.clientY - panStart.y;
      state.view.cx = panStart.cx - dx / state.view.zoom;
      state.view.cy = panStart.cy + dy / state.view.zoom;
      renderAll();
      return;
    }

    if (state.transformOp && state.transformOp.dragging) {
      let dx = (state.transformOp.dragStartDx || 0) + (mw.x - state.transformOp.dragStartWorld.x);
      let dy = (state.transformOp.dragStartDy || 0) + (mw.y - state.transformOp.dragStartWorld.y);
      if (state.snapGrid) {
        dx = Math.round(dx / state.gridStep) * state.gridStep;
        dy = Math.round(dy / state.gridStep) * state.gridStep;
      }
      state.transformOp.dx = dx;
      state.transformOp.dy = dy;
      updateSelectionBars();
      renderWallsAndDraft();
      return;
    }

    if (isDraggingVertex && dragVertexIdx >= 0) {
      dragMoved = true;
      // Поиск ближайшей другой точки для смыкания (привязка в радиусе 16px)
      let snapTarget = -1;
      let bestSnapDist = 16;
      state.points.forEach((p, idx) => {
        if (idx === dragVertexIdx) return;
        const sp = worldToScreen(p.x, p.y);
        const d = Math.hypot(sp.x - local.x, sp.y - local.y);
        if (d < bestSnapDist) {
          bestSnapDist = d;
          snapTarget = idx;
        }
      });
      state.mergeTargetIdx = -1;

      let nx = mw.x, ny = mw.y;
      if (snapTarget >= 0) {
        nx = state.points[snapTarget].x;
        ny = state.points[snapTarget].y;
      } else if (state.snapGrid) {
        nx = Math.round(nx / state.gridStep) * state.gridStep;
        ny = Math.round(ny / state.gridStep) * state.gridStep;
      }
      // Ограничение перемещения, если смежные стены закреплены замком 🔒
      const lockedNbrs = [];
      state.edges.forEach(([u, v]) => {
        if (!isEdgeLocked(u, v)) return;
        if (u === dragVertexIdx) lockedNbrs.push({ n: v, len: GEO.dist(state.points[u], state.points[v]) });
        else if (v === dragVertexIdx) lockedNbrs.push({ n: u, len: GEO.dist(state.points[u], state.points[v]) });
      });
      const mergeTol = Math.max(0.05, 14 / Math.max(1, state.view.zoom));
      if (dragLockedSnapshot && (lockedNbrs.length >= 2 || dragLockedSnapshot.angConstraints.length > 0 || dragLockedSnapshot.hasPinned)) {
        const solved = solveLockedEdgesDrag(dragLockedSnapshot, { x: nx, y: ny }, state.points);
        if (solved.maxError > 0.05) return;
        if (snapTarget >= 0 && GEO.dist(solved.points[dragVertexIdx], state.points[snapTarget]) <= mergeTol) {
          state.mergeTargetIdx = snapTarget;
          solved.points[dragVertexIdx] = { x: state.points[snapTarget].x, y: state.points[snapTarget].y };
        }
        let movedActually = false;
        for (const vi of dragLockedSnapshot.comp) {
          const prevPt = state.points[vi];
          const nextPt = solved.points[vi];
          if (prevPt && nextPt && Math.hypot(nextPt.x - prevPt.x, nextPt.y - prevPt.y) > 1e-5) {
            movedActually = true;
            break;
          }
        }
        state.points = solved.points;
        state.closureMeta = null;
        if (movedActually && clearExtraMeasuresOnGeometryChange()) dragClearedMeasures = true;
        recalcAndRender();
        return;
      }
      if (lockedNbrs.length === 1) {
        const nbr = lockedNbrs[0];
        const snapEdge = dragLockedSnapshot && dragLockedSnapshot.compEdges.find(
          ce => (ce.u === dragVertexIdx && ce.v === nbr.n) || (ce.v === dragVertexIdx && ce.u === nbr.n)
        );
        const c = state.points[nbr.n], r = snapEdge ? snapEdge.len : nbr.len;
        if (snapTarget >= 0 && snapTarget !== nbr.n && Math.abs(GEO.dist(c, state.points[snapTarget]) - r) <= mergeTol) {
          nx = state.points[snapTarget].x;
          ny = state.points[snapTarget].y;
          state.mergeTargetIdx = snapTarget;
        } else {
          const d = Math.hypot(nx - c.x, ny - c.y) || 1;
          nx = c.x + ((nx - c.x) / d) * r;
          ny = c.y + ((ny - c.y) / d) * r;
        }
      } else if (snapTarget >= 0) {
        state.mergeTargetIdx = snapTarget;
      }
      const prevPt = state.points[dragVertexIdx];
      const movedActually = prevPt && Math.hypot(nx - prevPt.x, ny - prevPt.y) > 1e-5;
      state.points[dragVertexIdx] = { x: nx, y: ny };
      state.closureMeta = null;
      if (movedActually && clearExtraMeasuresOnGeometryChange()) dragClearedMeasures = true;
      recalcAndRender();
      return;
    }

    if (state.selBox) {
      state.selBox.currScreen = local;
      renderWallsAndDraft();
      return;
    }

    if (state.mode === 'draw') {
      const vh = findVertexNearScreen(local.x, local.y, 13);
      if (vh >= 0 && vh !== state.activeVertexIdx) {
        state.trackedVertices = [...state.trackedVertices.filter(x => x !== vh), vh].slice(-4);
      }
      renderWallsAndDraft();
      renderVertices();
      return;
    }

    if (state.mode === 'trim') {
      state.hoverTrimInfo = computeTrimHover(local.x, local.y);
      renderWallsAndDraft();
      return;
    }

    if (state.mode === 'measure') {
      state.measureHover = getMeasureSnapPoint(local, mw, state.measureStart);
      renderWallsAndDraft();
      return;
    }

    state.hoverEdgeIdx = findEdgeNearScreen(local.x, local.y, 11);
    state.hoverVertexIdx = findVertexNearScreen(local.x, local.y, 13);
    if (state.mode === 'points' || state.mode === 'connect') renderWallsAndDraft();
  });

  window.addEventListener('pointerup', (e) => {
    if (e.button === 2 && rmbDownPos) {
      const moved = Math.hypot(e.clientX - rmbDownPos.x, e.clientY - rmbDownPos.y);
      if (moved < 5) {
        openContextMenu(e.clientX, e.clientY, rmbDownPos.sx, rmbDownPos.sy);
      }
      rmbDownPos = null;
    }
    isPanning = false;
    if (state.transformOp && state.transformOp.dragging) {
      state.transformOp.dragging = false;
    }
    if (isDraggingVertex) {
      const fromIdx = dragVertexIdx;
      const intoIdx = state.mergeTargetIdx;
      isDraggingVertex = false;
      dragVertexIdx = -1;
      dragLockedSnapshot = null;
      state.mergeTargetIdx = -1;
      if (intoIdx >= 0 && intoIdx !== fromIdx && state.points[fromIdx] && state.points[intoIdx]) {
        dragMoved = false;
        dragClearedMeasures = false;
        mergeVertices(fromIdx, intoIdx);
        return;
      }
      if (dragMoved) pushHistory();
      if (dragClearedMeasures) showToast('Доп. замеры удалены — геометрия изменена');
      dragMoved = false;
      dragClearedMeasures = false;
    }
    if (state.selBox) {
      const { startScreen, currScreen } = state.selBox;
      const moved = Math.hypot(currScreen.x - startScreen.x, currScreen.y - startScreen.y);
      if (moved > 5) {
        const minX = Math.min(startScreen.x, currScreen.x), maxX = Math.max(startScreen.x, currScreen.x);
        const minY = Math.min(startScreen.y, currScreen.y), maxY = Math.max(startScreen.y, currScreen.y);
        const crossing = currScreen.x < startScreen.x;
        state.points.forEach((p, idx) => {
          const s = worldToScreen(p.x, p.y);
          if (s.x >= minX && s.x <= maxX && s.y >= minY && s.y <= maxY) state.selectedVertices.add(idx);
        });
        state.edges.forEach(([u, v], idx) => {
          const a = worldToScreen(state.points[u].x, state.points[u].y);
          const b = worldToScreen(state.points[v].x, state.points[v].y);
          const inA = a.x >= minX && a.x <= maxX && a.y >= minY && a.y <= maxY;
          const inB = b.x >= minX && b.x <= maxX && b.y >= minY && b.y <= maxY;
          if (crossing ? (inA || inB || boxIntersectsSeg(minX, minY, maxX, maxY, a, b)) : (inA && inB)) {
            state.selectedEdges.add(idx);
            state.selectedFictEdgeKey = edgePairKey(u, v);
          }
        });
        syncFictCardSelection();
      }
      state.selBox = null;
      renderAll();
    }
  });

  // Клавиатура: ввод длины прямо при черчении (без перехвата цифр 1/2/3!), Undo/Redo, Delete, Esc, Space
  window.addEventListener('keydown', (e) => {
    const tag = (e.target && e.target.tagName) || '';
    const inInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT';

    if (e.code === 'Space' && !inInput) { spaceHeld = true; e.preventDefault(); }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !inInput) {
      e.preventDefault();
      if (e.shiftKey) el.btnRedo.click();
      else el.btnUndo.click();
      return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y' && !inInput) {
      e.preventDefault(); el.btnRedo.click(); return;
    }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !inInput && state.mode === 'edit') {
      e.preventDefault();
      state.points.forEach((_, i) => state.selectedVertices.add(i));
      state.edges.forEach((_, i) => state.selectedEdges.add(i));
      renderAll();
      return;
    }
    if (inInput) return;

    // Прямой ввод длины с клавиатуры в режиме «Линия»!
    if (state.mode === 'draw' && state.activeVertexIdx >= 0) {
      if (/^[0-9]$/.test(e.key) || e.key === '.' || e.key === ',') {
        e.preventDefault();
        state.draftLenStr += (e.key === '.' ? ',' : e.key);
        el.liveLengthInput.value = state.draftLenStr;
        renderWallsAndDraft();
        return;
      }
      if (e.key === 'Backspace') {
        e.preventDefault();
        state.draftLenStr = state.draftLenStr.slice(0, -1);
        el.liveLengthInput.value = state.draftLenStr;
        renderWallsAndDraft();
        return;
      }
      if (e.key === 'Enter' && state.draftLenStr.trim() !== '') {
        e.preventDefault();
        commitTypedDraftSegment();
        return;
      }
    }

    if (e.key === 'Escape') {
      state.activeVertexIdx = -1;
      state.connectStartIdx = -1;
      state.measureStart = null;
      state.measureHover = null;
      state.draftLenStr = '';
      state.transformOp = null;
      state.lockedSectionIdx = -1;
      state.selectedVertices.clear();
      state.selectedEdges.clear();
      hideSectionTooltip();
      closeWallPopover();
      closeBasePopover();
      el.ctxMenu.classList.add('hidden');
      syncToolbarUI(); renderAll();
      return;
    }
    if ((e.key === 'Delete' || e.key === 'Backspace') && state.mode === 'edit') {
      if (state.selectedVertices.size > 0 || state.selectedEdges.size > 0) {
        e.preventDefault();
        deleteSelected();
      }
    }
  });

  window.addEventListener('keyup', (e) => {
    if (e.code === 'Space') spaceHeld = false;
  });

  // Адаптивный ресайз холста
  window.addEventListener('resize', () => { renderAll(); });
}

function boxIntersectsSeg(minX, minY, maxX, maxY, a, b) {
  const c1 = { x: minX, y: minY }, c2 = { x: maxX, y: minY }, c3 = { x: maxX, y: maxY }, c4 = { x: minX, y: maxY };
  return !!(GEO.segmentsIntersect(a, b, c1, c2, false) || GEO.segmentsIntersect(a, b, c2, c3, false) ||
    GEO.segmentsIntersect(a, b, c3, c4, false) || GEO.segmentsIntersect(a, b, c4, c1, false));
}

function commitTypedDraftSegment() {
  if (state.mode !== 'draw' || state.activeVertexIdx < 0) return;
  const valM = parseUnitToMeters(state.draftLenStr || el.liveLengthInput.value);
  if (!Number.isFinite(valM) || valM <= 0.0005) { showToast('Введите положительную длину отрезка'); return; }
  const tgt = getDraftTargetPoint(state.mouseWorld);
  const ap = state.points[state.activeVertexIdx];
  let dx = tgt.pt.x - ap.x, dy = tgt.pt.y - ap.y;
  if (Math.hypot(dx, dy) < 1e-6) { dx = 1; dy = 0; }
  const d = Math.hypot(dx, dy);
  const finalPt = { x: ap.x + (dx / d) * valM, y: ap.y + (dy / d) * valM };
  // Проверяем, не совпало ли с существующей вершиной (замыкание вводом последней длины!)
  let closeTo = -1;
  for (let i = 0; i < state.points.length; i++) {
    if (i !== state.activeVertexIdx && Math.hypot(state.points[i].x - finalPt.x, state.points[i].y - finalPt.y) < 0.025) {
      closeTo = i; break;
    }
  }
  placeDraftSegmentTo({ pt: closeTo >= 0 ? state.points[closeTo] : finalPt, closeToIdx: closeTo, perpInfo: null, isInsideCutout: tgt.isInsideCutout });
}

function placeDraftSegmentTo(tgt) {
  const u = state.activeVertexIdx;
  const prevLoopsCount = state.computed.loops.length;
  const prevHolesArea = state.computed.holesArea;
  let targetIdx = tgt.closeToIdx;
  let closedNow = false;

  if (tgt.perpInfo) {
    targetIdx = splitEdgeAt(tgt.perpInfo.eIdx, { x: tgt.pt.x, y: tgt.pt.y });
    if (!isEdgeExists(u, targetIdx)) state.edges.push([u, targetIdx]);
    closedNow = true;
  } else if (targetIdx >= 0) {
    if (!isEdgeExists(u, targetIdx)) {
      state.edges.push([u, targetIdx]);
      closedNow = true;
    }
  } else {
    targetIdx = state.points.length;
    state.points.push({ x: tgt.pt.x, y: tgt.pt.y });
    state.edges.push([u, targetIdx]);
  }

  state.draftLenStr = '';
  el.liveLengthInput.value = '';
  state.closureMeta = null;
  const cleared = clearExtraMeasuresOnGeometryChange();
  const nextComp = computeModel();
  if (closedNow && nextComp.loops.length > prevLoopsCount) {
    state.activeVertexIdx = -1;
    pushHistory(); recalcAndRender();
    if (nextComp.holesArea > prevHolesArea + 0.0005) {
      showToast(`− Вырез замкнут и вычтен (${GEO.fmtDisp(nextComp.holesArea - prevHolesArea, 3)} м²)`);
    } else {
      showToast(cleared ? 'Контур замкнут (доп. замеры сброшены)' : 'Контур замкнут — площадь рассчитана');
    }
  } else {
    state.activeVertexIdx = targetIdx;
    pushHistory(); recalcAndRender();
    if (cleared) showToast('Доп. замеры удалены — геометрия изменена');
  }
}
