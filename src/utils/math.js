import { SUB_DIGITS } from '../constants.js';

// Безопасный парсер вещественного числа (поддерживает и точку, и запятую)
export function parseNum(str) {
  if (str === null || str === undefined) return NaN;
  const cleaned = String(str).trim().replace(/\s+/g, '').replace(',', '.');
  if (cleaned === '') return NaN;
  const v = Number(cleaned);
  return Number.isFinite(v) ? v : NaN;
}

// Безопасное вычисление математических формул без произвольного доступа
export function safeEvalMath(expr) {
  if (!expr || typeof expr !== 'string') return NaN;
  let s = expr
    .replace(/,/g, '.')
    .replace(/×|·/g, '*')
    .replace(/−|–/g, '-')
    .replace(/÷/g, '/')
    .replace(/²/g, '^2')
    .replace(/π/g, 'Math.PI')
    .replace(/\bpi\b/gi, 'Math.PI')
    .replace(/\bsqrt\s*\(/gi, 'Math.sqrt(')
    .replace(/\babs\s*\(/gi, 'Math.abs(')
    .replace(/\bsin\s*\(([^()]+)\s*°\s*\)/gi, 'Math.sin(($1)*Math.PI/180)')
    .replace(/\bcos\s*\(([^()]+)\s*°\s*\)/gi, 'Math.cos(($1)*Math.PI/180)')
    .replace(/\bsin\s*\(/gi, 'Math.sin(')
    .replace(/\bcos\s*\(/gi, 'Math.cos(')
    .replace(/\^/g, '**');
  // Защита: разрешаем только математические токены
  const stripped = s.replace(/Math\.(sqrt|abs|sin|cos|PI)/g, '');
  if (!/^[0-9+\-*/().,\s]+$/.test(stripped)) return NaN;
  try {
    // eslint-disable-next-line no-new-func
    const val = Function('"use strict"; return (' + s + ');')();
    return Number.isFinite(val) ? val : NaN;
  } catch {
    return NaN;
  }
}

// Очистка строки формулы для копирования (убираем случайные ++, +-, лишние пробелы)
export function sanitizeCopyExpr(expr) {
  let s = String(expr || '')
    .replace(/,/g, '.')
    .replace(/×|·/g, '*')
    .replace(/−/g, '-')
    .replace(/\s+/g, ' ')
    .trim();
  for (let i = 0; i < 4; i++) {
    s = s
      .replace(/\+\s*\+/g, '+')
      .replace(/\+\s*-/g, '-')
      .replace(/-\s*\+/g, '-')
      .replace(/-\s*-/g, '+')
      .replace(/\(\s*\+/g, '(');
  }
  return s;
}

export function vertexLabel(idx) {
  let n = idx;
  let s = '';
  do {
    s = String.fromCharCode(65 + (n % 26)) + s;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return s;
}
export function toSubscript(n) {
  return String(n).split('').map(ch => SUB_DIGITS[Number(ch)] ?? ch).join('');
}
export function edgePairKey(u, v) {
  return `${Math.min(u, v)}_${Math.max(u, v)}`;
}

export function remapSegToken(tok, oldToNew) {
  let m = /^v(\d+)$/.exec(tok);
  if (m) {
    const nv = oldToNew[Number(m[1])];
    return (nv !== undefined && nv >= 0) ? `v${nv}` : null;
  }
  m = /^w(\d+)-(\d+)r(\d+)$/.exec(tok);
  if (m) {
    const nu = oldToNew[Number(m[1])], nv = oldToNew[Number(m[2])], nr = oldToNew[Number(m[3])];
    if (nu === undefined || nv === undefined || nr === undefined || nu < 0 || nv < 0 || nr < 0 || nu === nv) return null;
    return `w${Math.min(nu, nv)}-${Math.max(nu, nv)}r${nr}`;
  }
  m = /^w(\d+)-(\d+)t(\d+)$/.exec(tok);
  if (m) {
    const nu = oldToNew[Number(m[1])], nv = oldToNew[Number(m[2])], nt0 = Number(m[3]);
    if (nu === undefined || nv === undefined || nu < 0 || nv < 0 || nu === nv) return null;
    const nt = nu < nv ? nt0 : (1000 - nt0);
    return `w${Math.min(nu, nv)}-${Math.max(nu, nv)}t${nt}`;
  }
  return /^p-?\d+_-?\d+$/.test(tok) ? tok : null;
}

export function remapSegKey(key, oldToNew) {
  let m = /^pair_(\d+)_(\d+)$/.exec(key);
  if (m) {
    const nu = oldToNew[Number(m[1])], nv = oldToNew[Number(m[2])];
    if (nu === undefined || nv === undefined || nu < 0 || nv < 0 || nu === nv) return null;
    return `pair_${Math.min(nu, nv)}_${Math.max(nu, nv)}`;
  }
  m = /^seg_(.+)_(.+)$/.exec(key);
  if (m) {
    const a = remapSegToken(m[1], oldToNew), b = remapSegToken(m[2], oldToNew);
    if (!a || !b || a === b) return null;
    const sorted = [a, b].sort();
    return `seg_${sorted[0]}_${sorted[1]}`;
  }
  return null;
}
