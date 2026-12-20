import { HOLE_COLOR, SECTION_PALETTE } from '../constants.js';
import { el } from '../dom.js';
import { GEO } from '../geometry/core.js';
import { state } from '../state.js';

// ==================== ТУЛТИП ФОРМУЛЫ УЧАСТКА ====================
export function showSectionTooltip(idx, e) {
  if (state.mode === 'measure') { hideSectionTooltip(); return; }
  const sec = state.computed.sections[idx];
  if (!sec) return;
  const pal = sec.effectiveHole ? HOLE_COLOR : SECTION_PALETTE[idx % SECTION_PALETTE.length];
  const dark = state.theme === 'dark';
  const dotColor = dark ? pal.dark : pal.light;
  const loopNum = sec.loopIdx + 1;
  const areaDisp = sec.type === 'gauss'
    ? `${sec.signedContrib >= 0 ? '+' : '−'}${GEO.fmtDisp(Math.abs(sec.signedContrib), 3)} м²`
    : `${sec.effectiveHole ? '−' : ''}${GEO.fmtDisp(Math.abs(sec.area), 3)} м²`;

  let html = `
    <div class="flex items-center justify-between gap-2 pb-1.5 border-b border-slate-200 dark:border-slate-700/80">
      <div class="flex items-center gap-1.5 min-w-0">
        <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${dotColor}"></span>
        <span class="font-bold text-slate-900 dark:text-white truncate">Фигура ${loopNum} · ${idx + 1}. ${sec.name}</span>
      </div>
      <span class="font-mono font-bold text-sky-600 dark:text-sky-400 shrink-0">${areaDisp}</span>
    </div>
    <div class="mt-2">
      <p class="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Формула</p>
      <p class="font-mono font-bold text-amber-600 dark:text-amber-400 mt-0.5">${sec.formulaSym}</p>
    </div>
  `;
  if (sec.steps && sec.steps.length) {
    html += `<div class="mt-2"><p class="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Этапы из входных данных</p><ul class="mt-0.5 space-y-0.5 text-[11px] text-slate-700 dark:text-slate-200 font-mono">`;
    sec.steps.forEach(st => { html += `<li>• ${st}</li>`; });
    html += `</ul></div>`;
  }
  html += `
    <div class="mt-2">
      <p class="text-[10px] font-semibold uppercase tracking-wide text-slate-400">Единая формула</p>
      <p class="font-mono text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 mt-0.5 break-words">${sec.formulaSub}</p>
    </div>
  `;
  if (sec.altFormula) {
    html += `<p class="mt-1.5 text-[10.5px] text-slate-500 dark:text-slate-400 leading-snug border-t border-slate-100 dark:border-slate-800 pt-1.5">${sec.altFormula}</p>`;
  }
  el.sectionTooltip.innerHTML = html;
  el.sectionTooltip.classList.remove('hidden');
  positionSectionTooltip(e);
}

export function positionSectionTooltip(e) {
  if (!e || el.sectionTooltip.classList.contains('hidden')) return;
  const paneRect = el.canvasContainer.getBoundingClientRect();
  const tW = el.sectionTooltip.offsetWidth || 320;
  const tH = el.sectionTooltip.offsetHeight || 190;
  let left = e.clientX - paneRect.left + 16;
  let top = e.clientY - paneRect.top + 16;
  if (left + tW > paneRect.width - 10) left = Math.max(10, e.clientX - paneRect.left - tW - 16);
  if (top + tH > paneRect.height - 10) top = Math.max(10, paneRect.height - tH - 10);
  el.sectionTooltip.style.left = `${left}px`;
  el.sectionTooltip.style.top = `${top}px`;
}

export function hideSectionTooltip() {
  if (state.lockedSectionIdx >= 0) return;
  el.sectionTooltip.classList.add('hidden');
}
