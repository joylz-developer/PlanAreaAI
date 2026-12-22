import { fmtAngle } from '../utils/format.js';
import { getEffectiveEdgeLength, getEffectiveSegmentLength, isEdgeFictActive } from '../utils/locks.js';
import { edgePairKey, safeEvalMath, sanitizeCopyExpr, toSubscript, vertexLabel } from '../utils/math.js';

// ==================== ГЕОМЕТРИЧЕСКОЕ ЯДРО ====================
export const GEO = {
  dist(a, b) {
    return Math.hypot(b.x - a.x, b.y - a.y);
  },
  cross(o, a, b) {
    return (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  },
  signedArea(pts) {
    let s = 0;
    for (let i = 0; i < pts.length; i++) {
      const j = (i + 1) % pts.length;
      s += pts[i].x * pts[j].y - pts[j].x * pts[i].y;
    }
    return 0.5 * s;
  },
  centroid(pts) {
    if (!pts.length) return { x: 0, y: 0 };
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < pts.length; i++) {
      const j = (i + 1) % pts.length;
      const cr = pts[i].x * pts[j].y - pts[j].x * pts[i].y;
      a += cr;
      cx += (pts[i].x + pts[j].x) * cr;
      cy += (pts[i].y + pts[j].y) * cr;
    }
    if (Math.abs(a) < 1e-9) {
      return {
        x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
        y: pts.reduce((s, p) => s + p.y, 0) / pts.length,
      };
    }
    return { x: cx / (3 * a), y: cy / (3 * a) };
  },
  // Гарантированное форматирование чисел без потери нулей у целых (90 → "90", 1.400 → "1.4")
  fmtSmart(val, dec = 3) {
    if (!Number.isFinite(val)) return '0';
    const d = Math.max(0, Math.min(7, dec));
    let s = Number(val).toFixed(d);
    if (s.includes('.')) {
      s = s.replace(/0+$/, '').replace(/\.$/, '');
    }
    if (s === '-0' || s === '') s = '0';
    return s;
  },
  fmtDisp(val, dec = 3) {
    return GEO.fmtSmart(val, dec).replace('.', ',');
  },
  projectOntoLine(p, a, b) {
    const vx = b.x - a.x, vy = b.y - a.y;
    const len2 = vx * vx + vy * vy;
    if (len2 < 1e-12) return { x: a.x, y: a.y, t: 0, dist: Math.hypot(p.x - a.x, p.y - a.y) };
    const t = ((p.x - a.x) * vx + (p.y - a.y) * vy) / len2;
    const x = a.x + t * vx, y = a.y + t * vy;
    return { x, y, t, dist: Math.hypot(p.x - x, p.y - y) };
  },
  pointToSegDist(p, a, b) {
    const pr = GEO.projectOntoLine(p, a, b);
    const t = Math.max(0, Math.min(1, pr.t));
    const x = a.x + t * (b.x - a.x), y = a.y + t * (b.y - a.y);
    return { x, y, t, dist: Math.hypot(p.x - x, p.y - y) };
  },
  sameLine(a1, a2, b1, b2, tol = 0.008) {
    const d1 = GEO.projectOntoLine(b1, a1, a2).dist;
    const d2 = GEO.projectOntoLine(b2, a1, a2).dist;
    return d1 < tol && d2 < tol;
  },
  segmentsIntersect(a, b, c, d, strict = true) {
    const rx = b.x - a.x, ry = b.y - a.y;
    const sx = d.x - c.x, sy = d.y - c.y;
    const denom = rx * sy - ry * sx;
    if (Math.abs(denom) < 1e-10) return null;
    const qpx = c.x - a.x, qpy = c.y - a.y;
    const t = (qpx * sy - qpy * sx) / denom;
    const u = (qpx * ry - qpy * rx) / denom;
    const eps = strict ? 1e-5 : -1e-6;
    const max = strict ? 1 - 1e-5 : 1 + 1e-6;
    if (t > eps && t < max && u > eps && u < max) {
      return { x: a.x + t * rx, y: a.y + t * ry, t, u };
    }
    return null;
  },
  lineIntersect2D(p1, d1, p2, d2) {
    const denom = d1.x * d2.y - d1.y * d2.x;
    if (Math.abs(denom) < 1e-10) return null;
    const t = ((p2.x - p1.x) * d2.y - (p2.y - p1.y) * d2.x) / denom;
    return { x: p1.x + t * d1.x, y: p1.y + t * d1.y, t };
  },
  circleCircleIntersect(c1, r1, c2, r2) {
    const dx = c2.x - c1.x, dy = c2.y - c1.y;
    const d = Math.hypot(dx, dy);
    if (d < 1e-8 || d > r1 + r2 + 1e-6 || d < Math.abs(r1 - r2) - 1e-6) return [];
    const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
    const h2 = Math.max(0, r1 * r1 - a * a);
    const h = Math.sqrt(h2);
    const xm = c1.x + (a * dx) / d, ym = c1.y + (a * dy) / d;
    if (h < 1e-7) return [{ x: xm, y: ym }];
    const rx = (-dy * h) / d, ry = (dx * h) / d;
    return [{ x: xm + rx, y: ym + ry }, { x: xm - rx, y: ym - ry }];
  },
  findEdgeSelfIntersections(points, edges) {
    const hits = [];
    for (let i = 0; i < edges.length; i++) {
      const [u1, v1] = edges[i];
      for (let j = i + 1; j < edges.length; j++) {
        const [u2, v2] = edges[j];
        if (u1 === u2 || u1 === v2 || v1 === u2 || v1 === v2) continue;
        const p = GEO.segmentsIntersect(points[u1], points[v1], points[u2], points[v2], true);
        if (p) hits.push({ e1: i, e2: j, x: p.x, y: p.y });
      }
    }
    return hits;
  },
  pointInPolygon(pt, poly) {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
      const xi = poly[i].x, yi = poly[i].y, xj = poly[j].x, yj = poly[j].y;
      const intersect = ((yi > pt.y) !== (yj > pt.y)) &&
        (pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-18) + xi);
      if (intersect) inside = !inside;
    }
    return inside;
  },
  pointOnPolyBoundary(pt, poly, tol = 1e-4) {
    for (let i = 0; i < poly.length; i++) {
      const j = (i + 1) % poly.length;
      if (GEO.pointToSegDist(pt, poly[i], poly[j]).dist < tol) return true;
    }
    return false;
  },
  // Возвращает гарантированно внутреннюю точку многоугольника (для проверки вложенности вырезов)
  interiorPoint(pts) {
    const c = GEO.centroid(pts);
    if (GEO.pointInPolygon(c, pts) && !GEO.pointOnPolyBoundary(c, pts, 1e-5)) return c;
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const p0 = pts[(i - 1 + n) % n], p1 = pts[i], p2 = pts[(i + 1) % n];
      if (GEO.cross(p0, p1, p2) > 1e-8) {
        const m = { x: (p0.x + p1.x + p2.x) / 3, y: (p0.y + p1.y + p2.y) / 3 };
        if (GEO.pointInPolygon(m, pts) && !GEO.pointOnPolyBoundary(m, pts, 1e-5)) return m;
      }
    }
    return c;
  },
  // Внутренние углы для CCW-ориентированного многоугольника (0..360°)
  interiorAngles(pts) {
    const n = pts.length;
    const out = [];
    for (let i = 0; i < n; i++) {
      const prev = pts[(i - 1 + n) % n];
      const curr = pts[i];
      const next = pts[(i + 1) % n];
      const aPrev = Math.atan2(prev.y - curr.y, prev.x - curr.x);
      const aNext = Math.atan2(next.y - curr.y, next.x - curr.x);
      let deg = ((aPrev - aNext) * 180) / Math.PI;
      while (deg < 0) deg += 360;
      while (deg >= 360) deg -= 360;
      out.push(deg);
    }
    return out;
  },
  // Поиск ВСЕХ замкнутых контуров (отдельных, смежных и вложенных вырезов, включая касания в 1 точке)
  findClosedLoops(points, edges) {
    if (points.length < 3 || edges.length < 3) return [];
    const adj = new Map();
    const addAdj = (u, v) => {
      if (!adj.has(u)) adj.set(u, []);
      if (!adj.get(u).includes(v)) adj.get(u).push(v);
    };
    const edgeKeys = new Set();
    edges.forEach(([u, v]) => {
      if (u === v || !points[u] || !points[v]) return;
      const k = edgePairKey(u, v);
      if (edgeKeys.has(k)) return;
      edgeKeys.add(k);
      addAdj(u, v);
      addAdj(v, u);
    });

    // Сортируем исходящие полурёбра по углу CCW
    adj.forEach((nbrs, u) => {
      nbrs.sort((a, b) =>
        Math.atan2(points[a].y - points[u].y, points[a].x - points[u].x) -
        Math.atan2(points[b].y - points[u].y, points[b].x - points[u].x)
      );
    });

    const visited = new Set();
    const rawCycles = [];
    adj.forEach((nbrs, u0) => {
      nbrs.forEach(v0 => {
        const startKey = `${u0}>${v0}`;
        if (visited.has(startKey)) return;
        const cycle = [];
        let u = u0, v = v0;
        let guard = 0;
        while (!visited.has(`${u}>${v}`) && guard++ < 500) {
          visited.add(`${u}>${v}`);
          cycle.push(u);
          const out = adj.get(v);
          if (!out || out.length === 0) break;
          const idx = out.indexOf(u);
          if (idx < 0) break;
          const nextV = out[(idx - 1 + out.length) % out.length];
          u = v;
          v = nextV;
        }
        if (u === u0 && v === v0 && cycle.length >= 3) {
          rawCycles.push(cycle);
        }
      });
    });

    // Рекурсивная очистка висячих мостов и разделение касаний в одной вершине (pinch vertices)
    const decomposeCycle = (cyc) => {
      // Убираем парные возвраты u-v-u
      const cleaned = cyc.slice();
      let changed = true;
      while (changed && cleaned.length >= 3) {
        changed = false;
        for (let i = 0; i < cleaned.length; i++) {
          const prev = cleaned[(i - 1 + cleaned.length) % cleaned.length];
          const next = cleaned[(i + 1) % cleaned.length];
          if (prev === next) {
            if (i === cleaned.length - 1) {
              cleaned.splice(i, 1);
              cleaned.splice(0, 1);
            } else {
              cleaned.splice(i, 2);
            }
            changed = true;
            break;
          }
        }
      }
      if (cleaned.length < 3) return [];
      // Если вершина повторяется — разделяем на простые циклы
      const seen = new Map();
      for (let i = 0; i < cleaned.length; i++) {
        const v = cleaned[i];
        if (seen.has(v)) {
          const s = seen.get(v);
          const sub1 = cleaned.slice(s, i);
          const sub2 = [...cleaned.slice(0, s), ...cleaned.slice(i)];
          return [...decomposeCycle(sub1), ...decomposeCycle(sub2)];
        }
        seen.set(v, i);
      }
      return [cleaned];
    };

    const simpleMap = new Map();
    rawCycles.forEach(raw => {
      decomposeCycle(raw).forEach(indices => {
        if (indices.length < 3) return;
        const pts = indices.map(idx => ({ x: points[idx].x, y: points[idx].y, vIdx: idx }));
        const sa = GEO.signedArea(pts);
        if (sa <= 1e-6) return; // Отсекаем внешнюю неограниченную грань
        // Канонический ключ цикла для стабильной идентификации
        const minIdx = indices.indexOf(Math.min(...indices));
        const rot = [...indices.slice(minIdx), ...indices.slice(0, minIdx)];
        const id = rot.join('-');
        if (!simpleMap.has(id)) {
          simpleMap.set(id, {
            id,
            indices,
            pts,
            area: sa,
            samplePt: GEO.interiorPoint(pts),
            depth: 0,
            isHole: false,
            parentId: null,
          });
        }
      });
    });

    const loops = Array.from(simpleMap.values()).sort((a, b) => b.area - a.area);
    // Вычисляем вложенность (глубина и родитель)
    for (let i = 0; i < loops.length; i++) {
      const L = loops[i];
      let parent = null;
      let depth = 0;
      for (let j = 0; j < loops.length; j++) {
        if (i === j) continue;
        const P = loops[j];
        if (P.area <= L.area + 1e-6) continue;
        if (GEO.pointInPolygon(L.samplePt, P.pts)) {
          depth++;
          if (!parent || P.area < parent.area) parent = P;
        }
      }
      L.depth = depth;
      L.parentId = parent ? parent.id : null;
      L.isHole = (depth % 2) === 1;
    }
    return loops;
  },
  // Умная триангуляция методом Ear Clipping с приоритетом ручных замеров и прямых углов (90°)
  triangulate(pts, mbLookup = {}) {
    const work = pts.map(p => ({ ...p }));
    const tris = [];
    const angleAt = (a, b, c) => {
      const v1x = a.x - b.x, v1y = a.y - b.y, v2x = c.x - b.x, v2y = c.y - b.y;
      const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
      if (l1 < 1e-9 || l2 < 1e-9) return 0;
      return (Math.acos(Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)))) * 180) / Math.PI;
    };
    const hasManualDiag = (p, q) => {
      if (!mbLookup || p.vIdx < 0 || q.vIdx < 0) return false;
      const k = `pair_${Math.min(p.vIdx, q.vIdx)}_${Math.max(p.vIdx, q.vIdx)}`;
      return Number.isFinite(mbLookup[k]) && mbLookup[k] > 0.001;
    };
    const isEar = (i) => {
      const n = work.length;
      const a = work[(i - 1 + n) % n], b = work[i], c = work[(i + 1) % n];
      if (GEO.cross(a, b, c) <= 1e-8) return false;
      for (let j = 0; j < n; j++) {
        if (j === (i - 1 + n) % n || j === i || j === (i + 1) % n) continue;
        const p = work[j];
        const c1 = GEO.cross(a, b, p), c2 = GEO.cross(b, c, p), c3 = GEO.cross(c, a, p);
        if (c1 >= -1e-8 && c2 >= -1e-8 && c3 >= -1e-8) return false;
      }
      return true;
    };
    let guard = 0;
    while (work.length > 3 && guard++ < 400) {
      let bestIdx = -1;
      let bestScore = -1e9;
      const n = work.length;
      for (let i = 0; i < n; i++) {
        if (!isEar(i)) continue;
        const a = work[(i - 1 + n) % n], b = work[i], c = work[(i + 1) % n];
        const angB = angleAt(a, b, c);
        // Наивысший приоритет — диагонали из доп. замеров пользователя, затем прямому углу 90°!
        const manualBonus = hasManualDiag(a, c) ? 5000 : 0;
        const isRight = Math.abs(angB - 90) < 0.8 ? 1000 : 0;
        const area = 0.5 * Math.abs(GEO.cross(a, b, c));
        const score = manualBonus + isRight + Math.min(angB, 180 - angB) * 0.5 + area * 0.1;
        if (score > bestScore) { bestScore = score; bestIdx = i; }
      }
      if (bestIdx < 0) break;
      const a = work[(bestIdx - 1 + n) % n], b = work[bestIdx], c = work[(bestIdx + 1) % n];
      tris.push({ type: 'triangle', name: 'Треугольник', pts: [a, b, c], area: 0.5 * Math.abs(GEO.cross(a, b, c)) });
      work.splice(bestIdx, 1);
    }
    if (work.length === 3) {
      const area = 0.5 * Math.abs(GEO.cross(work[0], work[1], work[2]));
      if (area > 1e-6) {
        tris.push({ type: 'triangle', name: 'Треугольник', pts: [work[0], work[1], work[2]], area });
      }
    }
    return tris;
  },
  // Разбиение на горизонтальные полосы (для режима «Авто (Фигуры)»)
  sliceByY(polyWithIdx) {
    const ysRaw = polyWithIdx.map(p => p.y).sort((a, b) => a - b);
    const ys = [];
    ysRaw.forEach(y => {
      if (ys.length === 0 || Math.abs(y - ys[ys.length - 1]) > 0.002) ys.push(y);
    });
    const out = [];
    const makeSlicePt = (hit, y) => {
      for (const p of polyWithIdx) {
        if (Math.hypot(p.x - hit.x, p.y - y) < 1e-3) {
          return { x: p.x, y: p.y, vIdx: p.vIdx };
        }
      }
      const u = hit.p.vIdx, v = hit.q.vIdx;
      let parentEdge = null;
      if (u >= 0 && v >= 0 && u !== v) {
        const lo = Math.min(u, v), hi = Math.max(u, v);
        const tRaw = (lo === u)
          ? (y - hit.p.y) / (hit.q.y - hit.p.y)
          : (y - hit.q.y) / (hit.p.y - hit.q.y);
        let refVIdx = -1;
        for (const vp of polyWithIdx) {
          if (vp.vIdx >= 0 && Math.abs(vp.y - y) < 1e-3) { refVIdx = vp.vIdx; break; }
        }
        parentEdge = { u: lo, v: hi, t: Math.max(0, Math.min(1, tRaw)), refVIdx };
      }
      return { x: hit.x, y, vIdx: -1, parentEdge };
    };

    for (let k = 0; k < ys.length - 1; k++) {
      const y0 = ys[k], y1 = ys[k + 1];
      if (y1 - y0 < 0.004) continue;
      const yMid = 0.5 * (y0 + y1);
      const hits = [];
      for (let i = 0; i < polyWithIdx.length; i++) {
        const p = polyWithIdx[i], q = polyWithIdx[(i + 1) % polyWithIdx.length];
        if (Math.abs(p.y - q.y) < 1e-6) continue;
        if ((p.y <= yMid && q.y >= yMid) || (q.y <= yMid && p.y >= yMid)) {
          const t = (yMid - p.y) / (q.y - p.y);
          hits.push({ x: p.x + t * (q.x - p.x), p, q });
        }
      }
      hits.sort((a, b) => a.x - b.x);
      for (let h = 0; h + 1 < hits.length; h += 2) {
        const eL = hits[h], eR = hits[h + 1];
        const intersectAtY = (edgeHit, yy) => ({
          x: edgeHit.p.x + ((yy - edgeHit.p.y) / (edgeHit.q.y - edgeHit.p.y)) * (edgeHit.q.x - edgeHit.p.x),
          p: edgeHit.p, q: edgeHit.q,
        });
        const bl = makeSlicePt(intersectAtY(eL, y0), y0);
        const br = makeSlicePt(intersectAtY(eR, y0), y0);
        const tr = makeSlicePt(intersectAtY(eR, y1), y1);
        const tl = makeSlicePt(intersectAtY(eL, y1), y1);
        const botW = Math.abs(br.x - bl.x);
        const topW = Math.abs(tr.x - tl.x);
        const hh = y1 - y0;
        const area = 0.5 * (botW + topW) * hh;
        if (area < 1e-6) continue;
        if (botW < 0.005) {
          out.push({ type: 'triangle', name: 'Треугольник', pts: [bl, tr, tl], area });
        } else if (topW < 0.005) {
          out.push({ type: 'triangle', name: 'Треугольник', pts: [bl, br, tr], area });
        } else if (Math.abs(bl.x - tl.x) < 0.005 && Math.abs(br.x - tr.x) < 0.005) {
          out.push({ type: 'rect', name: Math.abs(botW - hh) < 0.005 ? 'Квадрат' : 'Прямоугольник', pts: [bl, br, tr, tl], area });
        } else if (Math.abs((br.x - bl.x) - (tr.x - tl.x)) < 0.005 && Math.abs(bl.x - tl.x) > 0.005) {
          out.push({ type: 'parallelogram', name: 'Параллелограмм', pts: [bl, br, tr, tl], area });
        } else {
          out.push({ type: 'trapezoid', name: 'Трапеция', pts: [bl, br, tr, tl], area });
        }
      }
    }
    return out;
  },
  // Разбиение по формуле Гаусса (вертикальные полосы до базовой линии y₀)
  gaussStrips(pts) {
    const y0 = Math.min(...pts.map(p => p.y));
    const strips = [];
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      const dx = q.x - p.x;
      if (Math.abs(dx) < 0.003) continue;
      const h1 = p.y - y0, h2 = q.y - y0;
      // Для CCW: движение вправо (dx > 0) — вычет нижнего участка, влево (dx < 0) — плюс!
      const signed = 0.5 * (h1 + h2) * (p.x - q.x);
      if (Math.abs(signed) < 1e-6) continue;
      const isRect = Math.abs(h1 - h2) < 0.003;
      const isTri = (h1 < 0.003 || h2 < 0.003);
      const signName = signed >= 0 ? '+' : '−';
      const shapeWord = isRect ? 'Прямоугольник' : (isTri ? 'Треугольник' : 'Трапеция');
      strips.push({
        type: 'gauss',
        gaussKind: isRect ? 'rect' : (isTri ? 'tri' : 'trap'),
        name: signed >= 0 ? `${shapeWord} (${signName})` : `Вычет: ${shapeWord.toLowerCase()} (${signName})`,
        pts: [{ x: p.x, y: y0, vIdx: -1 }, { x: q.x, y: y0, vIdx: -1 }, q, p],
        p, q, y0, h1, h2, dx: Math.abs(dx),
        area: Math.abs(signed),
        signedArea: signed,
      });
    }
    // Сортируем: сначала плюсы (по убыванию площади), затем минусы
    strips.sort((a, b) => {
      if ((a.signedArea >= 0) !== (b.signedArea >= 0)) return a.signedArea >= 0 ? -1 : 1;
      return Math.abs(b.signedArea) - Math.abs(a.signedArea);
    });
    return strips;
  },
  // Объединяет смежные не-прямоугольные полосы (например, трапецию + Δ с виртуальной точкой T₁ на стене)
  // и разбивает объединённый участок на простые фигуры, если есть прямой угол 90° или ручной доп. замер диагонали.
  optimizeAutoSections(secs, mbLookup = {}) {
    if (!secs || secs.length < 2) return secs;
    const isRightTrap = (sec) => {
      if (sec.type !== 'trapezoid' || !sec.pts || sec.pts.length !== 4) return false;
      const [bl, br, tr, tl] = sec.pts;
      return Math.abs(tl.x - bl.x) < 0.006 || Math.abs(tr.x - br.x) < 0.006;
    };
    const isSimpleLocked = (sec) => sec.type === 'rect' || sec.type === 'parallelogram' || isRightTrap(sec);
    const ptSame = (a, b) => Math.hypot(a.x - b.x, a.y - b.y) < 2e-3;
    const hasManualPair = (pts) => {
      if (!mbLookup) return false;
      const n = pts.length;
      for (let i = 0; i < n; i++) {
        for (let j = i + 2; j < n; j++) {
          if (i === 0 && j === n - 1) continue;
          const u = pts[i].vIdx, v = pts[j].vIdx;
          if (u < 0 || v < 0) continue;
          const k = `pair_${Math.min(u, v)}_${Math.max(u, v)}`;
          if (Number.isFinite(mbLookup[k]) && mbLookup[k] > 0.001) return true;
        }
      }
      return false;
    };
    const hasRightAngleVertex = (pts) => {
      const n = pts.length;
      for (let i = 0; i < n; i++) {
        const a = pts[(i - 1 + n) % n], b = pts[i], c = pts[(i + 1) % n];
        if (a.vIdx < 0 || b.vIdx < 0 || c.vIdx < 0) continue;
        if (GEO.cross(a, b, c) <= 1e-6) continue;
        const v1x = a.x - b.x, v1y = a.y - b.y, v2x = c.x - b.x, v2y = c.y - b.y;
        const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
        if (l1 < 1e-6 || l2 < 1e-6) continue;
        const ang = (Math.acos(Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)))) * 180) / Math.PI;
        if (Math.abs(ang - 90) < 0.8) return true;
      }
      return false;
    };
    const tryMergePair = (secA, secB) => {
      if (isSimpleLocked(secA) || isSimpleLocked(secB)) return null;
      const pA = secA.pts, pB = secB.pts;
      if (!pA || !pB || pA.length < 3 || pB.length < 3) return null;
      let sharedA = -1, sharedB = -1;
      for (let i = 0; i < pA.length; i++) {
        const a1 = pA[i], a2 = pA[(i + 1) % pA.length];
        for (let j = 0; j < pB.length; j++) {
          const b1 = pB[j], b2 = pB[(j + 1) % pB.length];
          if (ptSame(a1, b2) && ptSame(a2, b1)) {
            if (a1.vIdx < 0 || a2.vIdx < 0) {
              sharedA = i; sharedB = j; break;
            }
          }
        }
        if (sharedA >= 0) break;
      }
      if (sharedA < 0) return null;
      // Соединяем два CCW контура без общего внутреннего ребра
      const merged = [];
      for (let k = 1; k < pA.length; k++) {
        merged.push(pA[(sharedA + k) % pA.length]);
      }
      for (let k = 1; k < pB.length; k++) {
        merged.push(pB[(sharedB + k) % pB.length]);
      }
      // Убираем коллинеарные виртуальные точки (vIdx < 0), лежащие на исходной стене
      let changed = true;
      while (changed && merged.length > 3) {
        changed = false;
        for (let i = 0; i < merged.length; i++) {
          const curr = merged[i];
          if (curr.vIdx >= 0) continue;
          const prev = merged[(i - 1 + merged.length) % merged.length];
          const next = merged[(i + 1) % merged.length];
          const span = Math.hypot(next.x - prev.x, next.y - prev.y);
          if (span > 1e-6 && Math.abs(GEO.cross(prev, curr, next)) / span < 0.004) {
            merged.splice(i, 1);
            changed = true;
            break;
          }
        }
      }
      const areaSum = secA.area + secB.area;
      const mergedArea = GEO.signedArea(merged);
      if (merged.length < 3 || Math.abs(mergedArea - areaSum) > 0.01) return null;
      const hasVirt = merged.some(p => p.vIdx < 0);
      if (hasManualPair(merged) || (!hasVirt && hasRightAngleVertex(merged))) {
        const tris = GEO.triangulate(merged, mbLookup);
        if (tris.length > 0 && Math.abs(tris.reduce((s, t) => s + t.area, 0) - mergedArea) < 0.01) {
          return tris;
        }
      }
      return null;
    };

    const result = secs.slice();
    let mergedAny = true;
    let guard = 0;
    while (mergedAny && guard++ < 10) {
      mergedAny = false;
      for (let i = 0; i < result.length; i++) {
        for (let j = i + 1; j < result.length; j++) {
          const repl = tryMergePair(result[i], result[j]);
          if (repl) {
            result.splice(j, 1);
            result.splice(i, 1, ...repl);
            mergedAny = true;
            break;
          }
        }
        if (mergedAny) break;
      }
    }
    // Если внутри отдельной трапеции (например, эркера без T₁) пользователь указал диагональ — разбиваем по ней
    const finalOut = [];
    result.forEach(sec => {
      if (sec.type === 'trapezoid' && sec.pts && sec.pts.length === 4 && hasManualPair(sec.pts)) {
        const tris = GEO.triangulate(sec.pts, mbLookup);
        if (tris.length > 0 && Math.abs(tris.reduce((s, t) => s + t.area, 0) - sec.area) < 0.01) {
          finalOut.push(...tris);
          return;
        }
      }
      finalOut.push(sec);
    });
    return finalOut;
  },
  // Вертикальная нарезка (симметрична sliceByY)
  sliceByX(polyWithIdx) {
    const swapped = polyWithIdx.map(p => ({ ...p, x: p.y, y: p.x })).reverse();
    const res = GEO.sliceByY(swapped);
    return res.map(sec => ({
      ...sec,
      pts: sec.pts.map(p => ({ ...p, x: p.y, y: p.x })).reverse(),
    }));
  },
  // Проверка, что отрезок (a,b) не пересекает другие рёбра полигона
  chordClearInPoly(a, b, pts, ignoreIdxSet) {
    const n = pts.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      if (ignoreIdxSet && (ignoreIdxSet.has(i) || ignoreIdxSet.has(j))) continue;
      if (GEO.dist(a, pts[i]) < 1e-4 || GEO.dist(a, pts[j]) < 1e-4) continue;
      if (GEO.dist(b, pts[i]) < 1e-4 || GEO.dist(b, pts[j]) < 1e-4) continue;
      const hit = GEO.segmentsIntersect(a, b, pts[i], pts[j], true);
      if (hit) return false;
    }
    return true;
  },
  // Отрезает прямоугольные выступы/карманы (например G–J–I–H на стене A–B) как отдельные прямоугольники
  // без создания лишних линий разбиения через всю комнату.
  peelRectangularProtrusions(origPts, mbLookup = {}) {
    const peeled = [];
    let pts = origPts.slice();
    const hasManualVertex = (vIdx) => {
      if (!mbLookup || vIdx < 0) return false;
      for (const k of Object.keys(mbLookup)) {
        const m = /^pair_(\d+)_(\d+)$/.exec(k);
        if (!m) continue;
        if ((Number(m[1]) === vIdx || Number(m[2]) === vIdx) && Number.isFinite(mbLookup[k]) && mbLookup[k] > 0.001) return true;
      }
      return false;
    };
    const angAt = (prev, cur, next) => {
      const x1 = prev.x - cur.x, y1 = prev.y - cur.y, x2 = next.x - cur.x, y2 = next.y - cur.y;
      const l1 = Math.hypot(x1, y1), l2 = Math.hypot(x2, y2);
      if (l1 < 1e-6 || l2 < 1e-6) return 0;
      return (Math.acos(Math.max(-1, Math.min(1, (x1 * x2 + y1 * y2) / (l1 * l2)))) * 180) / Math.PI;
    };
    let guard = 0;
    while (pts.length >= 6 && guard++ < 12) {
      let found = false;
      const n = pts.length;
      const origArea = Math.abs(GEO.signedArea(pts));
      for (let i = 0; i < n; i++) {
        const pPrev = pts[(i - 1 + n) % n];
        const p0 = pts[i];
        const p1 = pts[(i + 1) % n];
        const p2 = pts[(i + 2) % n];
        const p3 = pts[(i + 3) % n];
        const pNext = pts[(i + 4) % n];
        if (hasManualVertex(p1.vIdx) || hasManualVertex(p2.vIdx)) continue;

        // p1 и p2 должны быть выпуклыми углами ~90°
        if (GEO.cross(p0, p1, p2) <= 1e-5 || GEO.cross(p1, p2, p3) <= 1e-5) continue;
        if (Math.abs(angAt(p0, p1, p2) - 90) > 1.8 || Math.abs(angAt(p1, p2, p3) - 90) > 1.8) continue;
        // p0 и p3 должны быть входящими (рефлексными) углами (выступ наружу от стены)
        if (GEO.cross(pPrev, p0, p1) >= -1e-5 || GEO.cross(p2, p3, pNext) >= -1e-5) continue;

        const d01 = GEO.dist(p0, p1), d23 = GEO.dist(p2, p3), d12 = GEO.dist(p1, p2);
        if (d01 < 0.01 || d23 < 0.01 || d12 < 0.01) continue;
        if (Math.abs(d01 - d23) > 0.015) continue;

        const mid = { x: 0.5 * (p0.x + p3.x), y: 0.5 * (p0.y + p3.y) };
        if (!GEO.pointInPolygon(mid, pts)) continue;
        const ign = new Set([i, (i + 1) % n, (i + 2) % n, (i + 3) % n]);
        if (!GEO.chordClearInPoly(p0, p3, pts, ign)) continue;

        const rectPts = [p0, p1, p2, p3];
        const rectArea = Math.abs(GEO.signedArea(rectPts));
        const rem = [];
        for (let k = 0; k < n; k++) {
          if (k === (i + 1) % n || k === (i + 2) % n) continue;
          rem.push(pts[k]);
        }
        const remArea = Math.abs(GEO.signedArea(rem));
        if (rem.length < 3 || Math.abs((remArea + rectArea) - origArea) > 0.015) continue;

        peeled.push({
          type: 'rect',
          name: Math.abs(d01 - d12) < 0.005 ? 'Квадрат' : 'Прямоугольник',
          pts: rectPts,
          area: rectArea,
        });
        pts = GEO.stripCollinear(rem, mbLookup);
        found = true;
        break;
      }
      if (!found) break;
    }
    return { peeled, rem: pts };
  },
  // Делит многоугольник продлением ребра от рефлексной вершины (>180°) до ближайшей противоположной стены
  reflexExtensionSplits(pts) {
    const n = pts.length;
    const splits = [];
    if (n < 5) return splits;
    const tryRay = (rIdx, dirX, dirY) => {
      const origin = pts[rIdx];
      let bestT = Infinity;
      let bestHit = null;
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        if (i === rIdx || j === rIdx) continue;
        const a = pts[i], b = pts[j];
        const ex = b.x - a.x, ey = b.y - a.y;
        const det = dirX * ey - dirY * ex;
        if (Math.abs(det) < 1e-6) continue;
        const rx = a.x - origin.x, ry = a.y - origin.y;
        const tRay = (rx * ey - ry * ex) / det;
        const tEdge = (rx * dirY - ry * dirX) / det;
        if (tRay <= 0.01 || tEdge < -0.005 || tEdge > 1.005) continue;
        if (tRay >= bestT) continue;
        const hx = origin.x + dirX * tRay;
        const hy = origin.y + dirY * tRay;
        let hitPt;
        let hitVertexIdx = -1;
        if (tEdge <= 0.01 || GEO.dist({ x: hx, y: hy }, a) < 0.015) {
          hitPt = { x: a.x, y: a.y, vIdx: a.vIdx };
          hitVertexIdx = i;
        } else if (tEdge >= 0.99 || GEO.dist({ x: hx, y: hy }, b) < 0.015) {
          hitPt = { x: b.x, y: b.y, vIdx: b.vIdx };
          hitVertexIdx = j;
        } else {
          const u = a.vIdx, v = b.vIdx;
          const parentEdge = (u >= 0 && v >= 0 && u !== v)
            ? { u: Math.min(u, v), v: Math.max(u, v), t: Math.max(0, Math.min(1, u < v ? tEdge : 1 - tEdge)), refVIdx: rIdx >= 0 && origin.vIdx >= 0 ? origin.vIdx : -1 }
            : null;
          hitPt = { x: hx, y: hy, vIdx: -1, parentEdge };
        }
        bestT = tRay;
        bestHit = { hitPt, edgeIdx: i, hitVertexIdx };
      }
      if (!bestHit) return null;
      const mid = { x: 0.5 * (origin.x + bestHit.hitPt.x), y: 0.5 * (origin.y + bestHit.hitPt.y) };
      if (!GEO.pointInPolygon(mid, pts)) return null;

      // Собираем два под-контура CCW
      const poly1 = [];
      const poly2 = [];
      if (bestHit.hitVertexIdx >= 0) {
        const hv = bestHit.hitVertexIdx;
        if (hv === (rIdx + 1) % n || hv === (rIdx - 1 + n) % n) return null;
        let k = rIdx;
        while (true) {
          poly1.push(pts[k]);
          if (k === hv) break;
          k = (k + 1) % n;
        }
        k = hv;
        while (true) {
          poly2.push(pts[k]);
          if (k === rIdx) break;
          k = (k + 1) % n;
        }
      } else {
        const ei = bestHit.edgeIdx;
        const hp = bestHit.hitPt;
        poly1.push(origin);
        let k = (rIdx + 1) % n;
        while (true) {
          poly1.push(pts[k]);
          if (k === ei) break;
          k = (k + 1) % n;
        }
        poly1.push(hp);

        poly2.push(hp);
        k = (ei + 1) % n;
        while (true) {
          poly2.push(pts[k]);
          if (k === rIdx) break;
          k = (k + 1) % n;
        }
      }
      if (poly1.length < 3 || poly2.length < 3) return null;
      const a1 = GEO.signedArea(poly1), a2 = GEO.signedArea(poly2);
      const aOrig = GEO.signedArea(pts);
      if (a1 < 0.002 || a2 < 0.002 || Math.abs((a1 + a2) - aOrig) > 0.015) return null;
      return [poly1, poly2];
    };

    for (let r = 0; r < n; r++) {
      const prev = pts[(r - 1 + n) % n];
      const cur = pts[r];
      const next = pts[(r + 1) % n];
      if (GEO.cross(prev, cur, next) >= -1e-5) continue;
      // Продление входящего ребра prev -> cur вперёд
      const l1 = GEO.dist(prev, cur);
      if (l1 > 1e-4) {
        const sp = tryRay(r, (cur.x - prev.x) / l1, (cur.y - prev.y) / l1);
        if (sp) splits.push(sp);
      }
      // Продление исходящего ребра next -> cur вперёд
      const l2 = GEO.dist(next, cur);
      if (l2 > 1e-4) {
        const sp = tryRay(r, (cur.x - next.x) / l2, (cur.y - next.y) / l2);
        if (sp) splits.push(sp);
      }
    }
    return splits;
  },
  // Оценка простоты разбиения (меньше — лучше: меньше фигур, меньше доп. точек T₁ и замеров)
  scoreDecomposition(secs) {
    if (!secs || secs.length === 0) return Infinity;
    const angAt = (v, q1, q2) => {
      const x1 = q1.x - v.x, y1 = q1.y - v.y, x2 = q2.x - v.x, y2 = q2.y - v.y;
      const l1 = Math.hypot(x1, y1), l2 = Math.hypot(x2, y2);
      if (l1 < 1e-6 || l2 < 1e-6) return 0;
      return (Math.acos(Math.max(-1, Math.min(1, (x1 * x2 + y1 * y2) / (l1 * l2)))) * 180) / Math.PI;
    };
    let score = 0;
    const virtKeys = new Set();
    const internalSegs = new Set();
    const subWalls = new Map();
    for (const s of secs) {
      score += 10;
      if (s.type === 'rect') score += 0;
      else if (s.type === 'parallelogram') score += 2;
      else if (s.type === 'trapezoid' && s.pts && s.pts.length === 4) {
        const [bl, br, tr, tl] = s.pts;
        const bLen = GEO.dist(bl, br) || 1;
        const ux = (br.x - bl.x) / bLen, uy = (br.y - bl.y) / bLen;
        const x1 = Math.abs((tl.x - bl.x) * ux + (tl.y - bl.y) * uy);
        const x2 = Math.abs((br.x - tr.x) * ux + (br.y - tr.y) * uy);
        score += (x1 < 0.015 || x2 < 0.015) ? 2 : 4;
      } else if (s.type === 'triangle' && s.pts && s.pts.length === 3) {
        const [a, b, c] = s.pts;
        const right = Math.abs(angAt(a, c, b) - 90) < 1.2 || Math.abs(angAt(b, a, c) - 90) < 1.2 || Math.abs(angAt(c, b, a) - 90) < 1.2;
        score += right ? 1 : 4;
      } else {
        score += 5;
      }
      const p = s.pts || [];
      for (let i = 0; i < p.length; i++) {
        const pt = p[i];
        const nx = p[(i + 1) % p.length];
        if (pt.vIdx < 0) virtKeys.add(`${Math.round(pt.x * 200)}_${Math.round(pt.y * 200)}`);
        if (pt.vIdx < 0 || nx.vIdx < 0) {
          if (pt.parentEdge && nx.parentEdge && edgePairKey(pt.parentEdge.u, pt.parentEdge.v) === edgePairKey(nx.parentEdge.u, nx.parentEdge.v)) {
            const pk = edgePairKey(pt.parentEdge.u, pt.parentEdge.v);
            subWalls.set(pk, (subWalls.get(pk) || 0) + 1);
          } else {
            const k1 = `${Math.round(pt.x * 200)}_${Math.round(pt.y * 200)}`;
            const k2 = `${Math.round(nx.x * 200)}_${Math.round(nx.y * 200)}`;
            internalSegs.add(k1 < k2 ? `${k1}|${k2}` : `${k2}|${k1}`);
          }
        }
      }
    }
    score += virtKeys.size * 5;
    score += internalSegs.size * 2;
    subWalls.forEach(cnt => { if (cnt > 1) score += (cnt - 1) * 2; });
    return score;
  },
  // Подбирает оптимальное разбиение для фигуры
  decompose(pts, mode, mbLookup = {}, depth = 0) {
    if (mode === 'triangles') return GEO.triangulate(pts, mbLookup);
    if (mode === 'trapezoids') return GEO.gaussStrips(pts);
    // Режим «Авто (Фигуры)»
    if (pts.length === 3) {
      return [{ type: 'triangle', name: 'Треугольник', pts: pts.slice(), area: Math.abs(GEO.signedArea(pts)) }];
    }
    const hasUserDiag = (poly) => {
      if (!mbLookup) return false;
      const n = poly.length;
      for (let i = 0; i < n; i++) {
        for (let j = i + 2; j < n; j++) {
          if (i === 0 && j === n - 1) continue;
          const u = poly[i].vIdx, v = poly[j].vIdx;
          if (u < 0 || v < 0) continue;
          const k = `pair_${Math.min(u, v)}_${Math.max(u, v)}`;
          if (Number.isFinite(mbLookup[k]) && mbLookup[k] > 0.001) return true;
        }
      }
      return false;
    };
    if (pts.length === 4) {
      const angs = GEO.interiorAngles(pts);
      if (angs.every(a => Math.abs(a - 90) < 0.8)) {
        const w = GEO.dist(pts[0], pts[1]), h = GEO.dist(pts[1], pts[2]);
        return [{ type: 'rect', name: Math.abs(w - h) < 0.005 ? 'Квадрат' : 'Прямоугольник', pts: pts.slice(), area: w * h }];
      }
      // Если пользователь явно задал диагональ четырёхугольника — разбиваем по ней
      if (hasUserDiag(pts)) {
        return GEO.triangulate(pts, mbLookup);
      }
      // Проверяем параллельность любой пары противоположных сторон (горизонтальной, вертикальной или наклонной!)
      const areParallel = (a, b, c, d) => {
        const l1 = GEO.dist(a, b), l2 = GEO.dist(c, d);
        if (l1 < 1e-4 || l2 < 1e-4) return false;
        const det = Math.abs(((b.x - a.x) * (d.y - c.y) - (b.y - a.y) * (d.x - c.x)) / (l1 * l2));
        return det < 0.025; // ≈ 1.4°
      };
      const par0 = areParallel(pts[0], pts[1], pts[2], pts[3]);
      const par1 = areParallel(pts[1], pts[2], pts[3], pts[0]);
      if (par0 || par1) {
        const bPts = par0 ? pts.slice() : [pts[1], pts[2], pts[3], pts[0]];
        const len0 = GEO.dist(bPts[0], bPts[1]);
        const len2 = GEO.dist(bPts[2], bPts[3]);
        const area4 = Math.abs(GEO.signedArea(bPts));
        if (Math.abs(len0 - len2) < 0.008) {
          return [{ type: 'parallelogram', name: 'Параллелограмм', pts: bPts, area: area4 }];
        }
        return [{ type: 'trapezoid', name: 'Трапеция', pts: bPts, area: area4 }];
      }
      // Иначе умная триангуляция с приоритетом прямого угла!
      return GEO.triangulate(pts, mbLookup);
    }

    // Шаг 1: Сначала отделяем прямоугольные выступы/ниши на стенах (например, G–J–I–H = 1493×275 мм)
    if (depth === 0) {
      const { peeled, rem } = GEO.peelRectangularProtrusions(pts, mbLookup);
      if (peeled.length > 0 && rem.length >= 3) {
        return [...peeled, ...GEO.decompose(rem, mode, mbLookup, depth + 1)];
      }
    }

    const origArea = Math.abs(GEO.signedArea(pts));
    const candidates = [];
    const addCandidate = (secs) => {
      if (!secs || secs.length === 0) return;
      const sumA = secs.reduce((s, x) => s + Math.abs(x.area || 0), 0);
      if (Math.abs(sumA - origArea) > 0.02) return;
      candidates.push({ secs, score: GEO.scoreDecomposition(secs) });
    };

    // Кандидат 1: горизонтальная нарезка (sliceByY)
    const slicedY = GEO.sliceByY(pts);
    if (slicedY.length > 0) addCandidate(GEO.optimizeAutoSections(slicedY, mbLookup));

    // Кандидат 2: вертикальная нарезка (sliceByX)
    const slicedX = GEO.sliceByX(pts);
    if (slicedX.length > 0) addCandidate(GEO.optimizeAutoSections(slicedX, mbLookup));

    // Кандидат 3: продление рёбер от рефлексных углов (>180°), например BC → EF
    if (depth < 2) {
      const extSplits = GEO.reflexExtensionSplits(pts);
      for (const [sub1, sub2] of extSplits) {
        const c1 = GEO.stripCollinear(sub1, mbLookup);
        const c2 = GEO.stripCollinear(sub2, mbLookup);
        const d1 = GEO.decompose(c1, mode, mbLookup, depth + 1);
        const d2 = GEO.decompose(c2, mode, mbLookup, depth + 1);
        addCandidate([...d1, ...d2]);
      }
    }

    if (candidates.length > 0) {
      candidates.sort((a, b) => a.score - b.score);
      return candidates[0].secs;
    }
    return GEO.triangulate(pts, mbLookup);
  },
  // Убирает коллинеарные точки (180° на прямой стене) только для расчёта разбиения,
  // чтобы добавление вспомогательной точки на стену не перекраивало формулу и не создавало лишние GT₁/T₁.
  stripCollinear(loopPts, mbLookup = null) {
    if (!loopPts || loopPts.length <= 3) return loopPts;
    const hasManualRef = (vIdx) => {
      if (!mbLookup || vIdx < 0) return false;
      for (const k of Object.keys(mbLookup)) {
        const m = /^pair_(\d+)_(\d+)$/.exec(k);
        if (!m) continue;
        if (Number(m[1]) === vIdx || Number(m[2]) === vIdx) {
          if (Number.isFinite(mbLookup[k]) && mbLookup[k] > 0.001) return true;
        }
      }
      return false;
    };
    const pts = loopPts.slice();
    let changed = true;
    while (changed && pts.length > 3) {
      changed = false;
      for (let i = 0; i < pts.length; i++) {
        const curr = pts[i];
        if (hasManualRef(curr.vIdx)) continue;
        const prev = pts[(i - 1 + pts.length) % pts.length];
        const next = pts[(i + 1) % pts.length];
        const span = GEO.dist(prev, next);
        if (span < 1e-6) continue;
        const perp = Math.abs(GEO.cross(prev, curr, next)) / span;
        const dot = (curr.x - prev.x) * (next.x - prev.x) + (curr.y - prev.y) * (next.y - prev.y);
        if (perp < 0.002 && dot >= -1e-4 && dot <= span * span + 1e-4) {
          pts.splice(i, 1);
          changed = true;
          break;
        }
      }
    }
    return pts;
  },
  // Строит контекст входных стен для сопоставления сегментов
  buildPolyContext(loopPts) {
    const n = loopPts.length;
    const walls = [];
    for (let i = 0; i < n; i++) {
      const p0 = loopPts[i], p1 = loopPts[(i + 1) % n];
      const u = p0.vIdx, v = p1.vIdx;
      const key = (u >= 0 && v >= 0) ? edgePairKey(u, v) : `e${i}`;
      const label = (u >= 0 && v >= 0) ? `${vertexLabel(u)}${vertexLabel(v)}` : `с${i + 1}`;
      const geomLen = GEO.dist(p0, p1);
      const effSeg = getEffectiveSegmentLength(p0, p1);
      const len = effSeg.hasFict ? effSeg.len : getEffectiveEdgeLength(u, v, geomLen);
      const isFict = effSeg.hasFict || isEdgeFictActive(u, v);
      walls.push({ u, v, p0, p1, key, label, len, geomLen, isFict });
    }
    return { walls, loopPts };
  },
  matchSegment(pa, pb, polyCtx) {
    const geomLen = GEO.dist(pa, pb);
    const effFict = getEffectiveSegmentLength(pa, pb);
    // 1) Прямое совпадение с входной стеной
    for (const w of polyCtx.walls) {
      if (!GEO.sameLine(w.p0, w.p1, pa, pb, 0.008)) continue;
      const tA = GEO.projectOntoLine(pa, w.p0, w.p1).t;
      const tB = GEO.projectOntoLine(pb, w.p0, w.p1).t;
      const lo = Math.min(tA, tB), hi = Math.max(tA, tB);
      if (Math.abs(lo) < 0.01 && Math.abs(hi - 1) < 0.01) {
        return { kind: 'wall', len: w.len, geomLen, name: w.label, isFict: w.isFict, wall: w };
      }
    }
    // 2) Совпадение с разностью параллельных стен (например, GD = AB − GH − CD)
    const isHoriz = Math.abs(pa.y - pb.y) < 0.006;
    const isVert = Math.abs(pa.x - pb.x) < 0.006;
    if (isHoriz || isVert) {
      const sameLineWalls = polyCtx.walls.filter(w => {
        if (!GEO.sameLine(w.p0, w.p1, pa, pb, 0.008)) return false;
        const t1 = GEO.projectOntoLine(w.p0, pa, pb).t;
        const t2 = GEO.projectOntoLine(w.p1, pa, pb).t;
        return Math.min(t1, t2) <= 0.02 && Math.max(t1, t2) >= -0.02 && !(Math.max(t1, t2) <= 0.01 || Math.min(t1, t2) >= 0.99);
      });
      // Поиск противоположной целой стены (например AB = 5, минус GH = 1.2 и CD = 1.2)
      const minC = isHoriz ? Math.min(pa.x, pb.x) : Math.min(pa.y, pb.y);
      const maxC = isHoriz ? Math.max(pa.x, pb.x) : Math.max(pa.y, pb.y);
      const spanWalls = polyCtx.walls.filter(w => {
        if (isHoriz && Math.abs(w.p0.y - w.p1.y) > 0.008) return false;
        if (isVert && Math.abs(w.p0.x - w.p1.x) > 0.008) return false;
        if (GEO.sameLine(w.p0, w.p1, pa, pb, 0.01)) return false;
        const wMin = isHoriz ? Math.min(w.p0.x, w.p1.x) : Math.min(w.p0.y, w.p1.y);
        const wMax = isHoriz ? Math.max(w.p0.x, w.p1.x) : Math.max(w.p0.y, w.p1.y);
        return w.geomLen >= geomLen - 0.005 && wMin <= minC + 0.01 && wMax >= maxC - 0.01;
      }).sort((a, b) => a.len - b.len);

      for (const big of spanWalls) {
        const bMin = isHoriz ? Math.min(big.p0.x, big.p1.x) : Math.min(big.p0.y, big.p1.y);
        const bMax = isHoriz ? Math.max(big.p0.x, big.p1.x) : Math.max(big.p0.y, big.p1.y);
        const remL = minC - bMin;
        const remR = bMax - maxC;
        const findSubWall = (lo, hi) => {
          if (hi - lo < 0.005) return null;
          return polyCtx.walls.find(w => {
            if (!GEO.sameLine(w.p0, w.p1, pa, pb, 0.015)) return false;
            const wMin = isHoriz ? Math.min(w.p0.x, w.p1.x) : Math.min(w.p0.y, w.p1.y);
            const wMax = isHoriz ? Math.max(w.p0.x, w.p1.x) : Math.max(w.p0.y, w.p1.y);
            return Math.abs(wMin - lo) < 0.012 && Math.abs(wMax - hi) < 0.012;
          });
        };
        const leftW = remL > 0.005 ? findSubWall(bMin, minC) : null;
        const rightW = remR > 0.005 ? findSubWall(maxC, bMax) : null;
        if ((remL <= 0.005 || leftW) && (remR <= 0.005 || rightW)) {
          const minus = [leftW, rightW].filter(Boolean);
          const val = big.len - minus.reduce((s, w) => s + w.len, 0);
          if (val > 0.002) {
            const sym = minus.length > 0
              ? `${big.label} − ${minus.map(w => w.label).join(' − ')}`
              : big.label;
            return {
              kind: 'diff',
              len: val,
              geomLen,
              name: (pa.vIdx >= 0 && pb.vIdx >= 0) ? `${vertexLabel(Math.min(pa.vIdx, pb.vIdx))}${vertexLabel(Math.max(pa.vIdx, pb.vIdx))}` : sym,
              isFict: big.isFict || minus.some(w => w.isFict),
              derivedParts: { big, minus },
              formulaSym: sym,
            };
          }
        }
      }
      // Проверяем простое совпадение линии с одной стеной через фиктив
      if (sameLineWalls.length > 0 && effFict.hasFict) {
        return { kind: 'diag', len: effFict.len, geomLen, name: 'отрезок', isFict: true };
      }
    }
    return { kind: 'diag', len: effFict.hasFict ? effFict.len : geomLen, geomLen, name: 'диаг.', isFict: effFict.hasFict };
  },
  // Поиск и связывание ВСЕХ недостающих замеров фигуры (T₁, T₂..., FT₁, DT₁, T₁E, IK, GD)
  computeLoopRequiredSegments(secs, polyCtx, mbLookup, loopPts) {
    const segMap = new Map();
    const virtPoints = [];
    if (!secs || !polyCtx) return { segMap, virtPoints };

    const findOrCreateVirt = (p) => {
      if (!p) return null;
      if (p.vIdx >= 0) {
        return { label: vertexLabel(p.vIdx), tok: `v${p.vIdx}`, isVirt: false, vIdx: p.vIdx, x: p.x, y: p.y };
      }
      for (const vp of virtPoints) {
        if (Math.hypot(vp.x - p.x, vp.y - p.y) < 1.5e-3) return vp;
      }
      const pe = p.parentEdge || null;
      let parentWall = null;
      if (pe) {
        parentWall = polyCtx.walls.find(w => w.u >= 0 && w.v >= 0 && edgePairKey(w.u, w.v) === edgePairKey(pe.u, pe.v)) || null;
      }
      if (!parentWall) {
        for (const w of polyCtx.walls) {
          const pr = GEO.projectOntoLine(p, w.p0, w.p1);
          if (pr.dist < 0.008 && pr.t > 0.01 && pr.t < 0.99) { parentWall = w; break; }
        }
      }
      const tok = pe
        ? (pe.refVIdx >= 0 ? `w${pe.u}-${pe.v}r${pe.refVIdx}` : `w${pe.u}-${pe.v}t${Math.round(pe.t * 1000)}`)
        : `p${Math.round(p.x * 1000)}_${Math.round(p.y * 1000)}`;
      const vp = {
        x: p.x, y: p.y, vIdx: -1, isVirt: true, tok, parentEdge: pe,
        parentWallKey: parentWall ? parentWall.key : null,
        parentWallLabel: parentWall ? parentWall.label : null,
        label: '',
      };
      virtPoints.push(vp);
      return vp;
    };

    secs.forEach(sec => {
      if (sec.type === 'gauss') return;
      (sec.pts || []).forEach(p => { if (p.vIdx < 0) findOrCreateVirt(p); });
    });
    virtPoints.sort((a, b) => a.y - b.y || a.x - b.x);
    virtPoints.forEach((vp, i) => { vp.label = `T${toSubscript(i + 1)}`; });

    const makeSegKey = (mA, mB) => {
      if (!mA.isVirt && !mB.isVirt) return `pair_${Math.min(mA.vIdx, mB.vIdx)}_${Math.max(mA.vIdx, mB.vIdx)}`;
      const sorted = [mA.tok, mB.tok].sort();
      return `seg_${sorted[0]}_${sorted[1]}`;
    };
    const makeSegName = (mA, mB) => {
      const ord = (mA.y < mB.y - 1e-3) || (Math.abs(mA.y - mB.y) <= 1e-3 && mA.x <= mB.x);
      return ord ? `${mA.label}${mB.label}` : `${mB.label}${mA.label}`;
    };
    const findContainingWall = (pA, pB) => {
      for (const w of polyCtx.walls) {
        if (!GEO.sameLine(w.p0, w.p1, pA, pB, 0.008)) continue;
        const tA = GEO.projectOntoLine(pA, w.p0, w.p1).t;
        const tB = GEO.projectOntoLine(pB, w.p0, w.p1).t;
        const lo = Math.min(tA, tB), hi = Math.max(tA, tB);
        if (lo >= -0.008 && hi <= 1.008 && (hi - lo) > 0.005 && (hi - lo) < 0.985) return w;
      }
      return null;
    };

    const registerSeg = (pA, pB, kindHint, secObj) => {
      const mA = findOrCreateVirt(pA), mB = findOrCreateVirt(pB);
      if (!mA || !mB || mA.tok === mB.tok) return null;
      const matched = GEO.matchSegment(pA, pB, polyCtx);
      if (matched.kind === 'wall' || matched.kind === 'diff') return null;

      const subWall = findContainingWall(pA, pB);
      const key = makeSegKey(mA, mB);
      if (!segMap.has(key)) {
        const geomLen = GEO.dist(pA, pB);
        const manualRaw = mbLookup ? mbLookup[key] : undefined;
        const hasManual = Number.isFinite(manualRaw) && manualRaw > 0.001;
        const kind = subWall ? 'subWall' : (kindHint || (mA.isVirt || mB.isVirt ? 'sliceLine' : 'triDiag'));
        const baseName = makeSegName(mA, mB);
        segMap.set(key, {
          key, baseName, kind, mA, mB,
          p1: { x: pA.x, y: pA.y }, p2: { x: pB.x, y: pB.y },
          geomLen,
          hasManual,
          manualVal: hasManual ? manualRaw : null,
          derivedLen: geomLen,
          effectiveLen: hasManual ? manualRaw : geomLen,
          method: hasManual ? 'manual' : (subWall ? 'needMeasure' : 'needMeasure'),
          needsMeasure: !hasManual,
          formulaSym: '',
          formulaSub: '',
          parentWallKey: subWall ? subWall.key : null,
          parentWallLabel: subWall ? subWall.label : null,
          parentWallLen: subWall ? subWall.len : null,
          complementaryKeys: [],
          complementaryNames: [],
          sections: [],
        });
      }
      const info = segMap.get(key);
      if (secObj && !info.sections.includes(secObj)) info.sections.push(secObj);
      return info;
    };

    // Регистрируем все внутренние и дробные отрезки всех участков
    secs.forEach(sec => {
      if (sec.type === 'gauss') return;
      const pts = sec.pts || [];
      for (let i = 0; i < pts.length; i++) {
        const pa = pts[i], pb = pts[(i + 1) % pts.length];
        const kindHint = (sec.type === 'triangle' && pa.vIdx >= 0 && pb.vIdx >= 0) ? 'triDiag' : 'sliceLine';
        registerSeg(pa, pb, kindHint, sec);
      }
    });

    // 1) Связываем смежные отрезки на одной стене (например, DT₁ и T₁E вдоль DE)
    const byWall = new Map();
    segMap.forEach(si => {
      if (si.kind === 'subWall' && si.parentWallKey) {
        if (!byWall.has(si.parentWallKey)) byWall.set(si.parentWallKey, []);
        byWall.get(si.parentWallKey).push(si);
      }
    });
    byWall.forEach(list => {
      if (list.length < 2) return;
      list.forEach(si => {
        const others = list.filter(o => o.key !== si.key);
        si.complementaryKeys = others.map(o => o.key);
        si.complementaryNames = others.map(o => o.baseName);
      });
      // Если все кроме одного измерены — последний вычисляется как стена − сумма измеренных!
      const propagateWall = () => {
        const unmeasured = list.filter(o => !o.hasManual && o.method !== 'wallComplement');
        if (unmeasured.length === 1) {
          const target = unmeasured[0];
          const known = list.filter(o => o.key !== target.key);
          const val = target.parentWallLen - known.reduce((s, k) => s + k.effectiveLen, 0);
          if (val > 0.001) {
            target.derivedLen = val;
            target.effectiveLen = val;
            target.method = 'wallComplement';
            target.needsMeasure = false;
            target.formulaSym = `${target.parentWallLabel} − ${known.map(k => k.baseName).join(' − ')}`;
            target.formulaSub = `${GEO.fmtDisp(target.parentWallLen, 3)} − ${known.map(k => GEO.fmtDisp(k.effectiveLen, 3)).join(' − ')} = ${GEO.fmtDisp(val, 3)} м`;
          }
        }
      };
      propagateWall();
    });

    // 1.5) Противоположные стороны прямоугольника равны (например, вырез G–J–I–H: GH = JI)
    secs.forEach(sec => {
      if (sec.type !== 'rect' || !sec.pts || sec.pts.length !== 4) return;
      const pts = sec.pts;
      for (let i = 0; i < 4; i++) {
        const a = pts[i], b = pts[(i + 1) % 4];
        const c = pts[(i + 2) % 4], d = pts[(i + 3) % 4];
        const kThis = makeSegKey(findOrCreateVirt(a), findOrCreateVirt(b));
        const si = segMap.get(kThis);
        if (!si || si.hasManual || !si.needsMeasure) continue;
        const oppMatch = GEO.matchSegment(c, d, polyCtx);
        if (oppMatch.kind === 'wall' || oppMatch.kind === 'diff') {
          si.derivedLen = oppMatch.len;
          si.effectiveLen = oppMatch.len;
          si.method = 'wallComplement';
          si.needsMeasure = false;
          si.formulaSym = oppMatch.name;
          si.formulaSub = `${GEO.fmtDisp(oppMatch.len, 3)} м (противоположная сторона прямоугольника)`;
          continue;
        }
        const kOpp = makeSegKey(findOrCreateVirt(c), findOrCreateVirt(d));
        const oppSi = segMap.get(kOpp);
        if (oppSi && (oppSi.hasManual || !oppSi.needsMeasure)) {
          si.derivedLen = oppSi.effectiveLen;
          si.effectiveLen = oppSi.effectiveLen;
          si.method = 'wallComplement';
          si.needsMeasure = false;
          si.formulaSym = oppSi.baseName;
          si.formulaSub = `${GEO.fmtDisp(oppSi.effectiveLen, 3)} м (противоположная сторона прямоугольника)`;
        }
      }
    });

    // 1.6) Суммирование коллинеарных известных отрезков (например, AB = AG + GH + HB после отделения выступа G–J–I–H)
    // и связывание коллинеарных лучей (например, BT₁ = BC + CT₁)
    const getKnownPieces = () => {
      const pieces = [];
      polyCtx.walls.forEach(w => pieces.push({ p1: w.p0, p2: w.p1, len: w.len, name: w.label, key: w.key, exact: true }));
      segMap.forEach(s => {
        if (s.hasManual || !s.needsMeasure) {
          pieces.push({ p1: s.p1, p2: s.p2, len: s.effectiveLen, name: s.baseName, key: s.key, exact: true });
        }
      });
      secs.forEach(sec => {
        if (sec.type !== 'rect' || !sec.pts || sec.pts.length !== 4) return;
        for (let i = 0; i < 4; i++) {
          const a = sec.pts[i], b = sec.pts[(i + 1) % 4];
          const mt = GEO.matchSegment(a, b, polyCtx);
          if (mt.kind === 'diff') {
            pieces.push({ p1: a, p2: b, len: mt.len, name: mt.name, key: `rect_${i}_${mt.name}`, exact: true });
          }
        }
      });
      return pieces;
    };
    const solveCollinearPartition = (targetSi, includePending = false) => {
      const len = targetSi.geomLen;
      if (len < 0.01) return null;
      const dx = (targetSi.p2.x - targetSi.p1.x) / len;
      const dy = (targetSi.p2.y - targetSi.p1.y) / len;
      const cands = [];
      const pushCand = (p1, p2, segLen, name, key, pending, deps) => {
        if (key === targetSi.key) return;
        if (!GEO.sameLine(targetSi.p1, targetSi.p2, p1, p2, 0.008)) return;
        const t1 = (p1.x - targetSi.p1.x) * dx + (p1.y - targetSi.p1.y) * dy;
        const t2 = (p2.x - targetSi.p1.x) * dx + (p2.y - targetSi.p1.y) * dy;
        const lo = Math.min(t1, t2), hi = Math.max(t1, t2);
        if (hi - lo < 0.005 || lo < -0.012 || hi > len + 0.012) return;
        if (hi - lo >= len - 0.005) return; // не сам же отрезок
        cands.push({ lo, hi, len: segLen, name, key, pending, deps });
      };
      getKnownPieces().forEach(pc => pushCand(pc.p1, pc.p2, pc.len, pc.name, pc.key, false, []));
      if (includePending) {
        segMap.forEach(s => {
          if (s.key === targetSi.key || !s.needsMeasure) return;
          pushCand(s.p1, s.p2, s.effectiveLen, s.baseName, s.key, true, [s.baseName]);
        });
      }
      cands.sort((a, b) => a.lo - b.lo || (b.hi - b.lo) - (a.hi - a.lo));
      let cur = 0;
      const chosen = [];
      const seenLo = new Set();
      while (cur < len - 0.01) {
        const next = cands.find(c => !c.pending && Math.abs(c.lo - cur) <= 0.015 && c.hi > cur + 0.005 && !seenLo.has(c.name))
          || (includePending ? cands.find(c => c.pending && Math.abs(c.lo - cur) <= 0.015 && c.hi > cur + 0.005 && !seenLo.has(c.name)) : null);
        if (!next) return null;
        chosen.push(next);
        seenLo.add(next.name);
        cur = next.hi;
      }
      return chosen.length >= 2 ? chosen : null;
    };
    for (let pass = 0; pass < 3; pass++) {
      let changed = false;
      segMap.forEach(si => {
        if (si.hasManual || !si.needsMeasure || si.kind === 'subWall') return;
        const parts = solveCollinearPartition(si, false);
        if (!parts) return;
        const val = parts.reduce((s, p) => s + p.len, 0);
        si.derivedLen = val;
        si.effectiveLen = val;
        si.method = 'wallComplement';
        si.needsMeasure = false;
        si.formulaSym = parts.map(p => p.name).join(' + ');
        si.formulaSub = `${parts.map(p => GEO.fmtDisp(p.len, 3)).join(' + ')} = ${GEO.fmtDisp(val, 3)} м`;
        changed = true;
      });
      if (!changed) break;
    }
    // Связываем длинный отрезок луча (например, BT₁ = BC + CT₁) с более коротким ещё не измеренным куском CT₁
    segMap.forEach(si => {
      if (si.hasManual || !si.needsMeasure || si.kind === 'subWall') return;
      const parts = solveCollinearPartition(si, true);
      if (!parts) return;
      const deps = Array.from(new Set(parts.flatMap(p => p.deps)));
      if (deps.length === 1 && parts.some(p => !p.pending)) {
        si.method = 'wallComplement';
        si.needsMeasure = false;
        si.pendingDeps = deps;
        si.formulaSym = parts.map(p => p.name).join(' + ');
        si.formulaSub = `${parts.map(p => p.pending ? p.name : GEO.fmtDisp(p.len, 3)).join(' + ')} ≈ ${GEO.fmtDisp(si.effectiveLen, 3)} м (после замера ${deps.join(', ')})`;
      }
    });

    // 2) Расчёт внутренних диагоналей и линий разбиения по т. Пифагора / т. косинусов
    const angleAtPt = (v, q1, q2) => {
      const x1 = q1.x - v.x, y1 = q1.y - v.y, x2 = q2.x - v.x, y2 = q2.y - v.y;
      const l1 = Math.hypot(x1, y1), l2 = Math.hypot(x2, y2);
      if (l1 < 1e-6 || l2 < 1e-6) return 0;
      return (Math.acos(Math.max(-1, Math.min(1, (x1 * x2 + y1 * y2) / (l1 * l2)))) * 180) / Math.PI;
    };

    const diagKeys = Array.from(segMap.keys()).filter(k => ['triDiag', 'sliceLine'].includes(segMap.get(k).kind));
    for (let pass = 0; pass < diagKeys.length + 1; pass++) {
      let improved = false;
      for (const dk of diagKeys) {
        const si = segMap.get(dk);
        if (si.hasManual || si.method === 'pythagoras' || si.method === 'cosines') continue;
        // Ищем треугольник, в котором si — сторона, а две другие известны
        for (const sec of si.sections) {
          if (sec.type !== 'triangle') continue;
          const pts = sec.pts;
          let eIdx = -1;
          for (let i = 0; i < 3; i++) {
            const pa = pts[i], pb = pts[(i + 1) % 3];
            const k = makeSegKey(findOrCreateVirt(pa), findOrCreateVirt(pb));
            if (k === dk) { eIdx = i; break; }
          }
          if (eIdx < 0) continue;
          const opp = pts[(eIdx + 2) % 3];
          const p1 = pts[eIdx], p2 = pts[(eIdx + 1) % 3];
          const sideInfo = (a, b) => {
            const mt = GEO.matchSegment(a, b, polyCtx);
            if (mt.kind === 'wall' || mt.kind === 'diff') return { known: true, len: mt.len, name: mt.name };
            const k = makeSegKey(findOrCreateVirt(a), findOrCreateVirt(b));
            const o = segMap.get(k);
            if (o && (o.hasManual || o.method === 'wallComplement' || o.method === 'pythagoras' || o.method === 'cosines')) {
              return { known: true, len: o.effectiveLen, name: o.baseName };
            }
            return { known: false };
          };
          const s1 = sideInfo(opp, p1), s2 = sideInfo(opp, p2);
          if (s1.known && s2.known) {
            const ang = angleAtPt(opp, p1, p2);
            const oppName = findOrCreateVirt(opp).label;
            if (Math.abs(ang - 90) < 0.8) {
              const val = Math.hypot(s1.len, s2.len);
              si.derivedLen = val;
              si.effectiveLen = val;
              si.method = 'pythagoras';
              si.needsMeasure = false;
              si.formulaSym = `√(${s1.name}² + ${s2.name}²)`;
              si.formulaSub = `√(${GEO.fmtDisp(s1.len, 3)}² + ${GEO.fmtDisp(s2.len, 3)}²) = ${GEO.fmtDisp(val, 3)} м`;
              improved = true;
              break;
            } else {
              const rad = (ang * Math.PI) / 180;
              const val = Math.sqrt(Math.max(0, s1.len * s1.len + s2.len * s2.len - 2 * s1.len * s2.len * Math.cos(rad)));
              si.derivedLen = val;
              si.effectiveLen = val;
              si.method = 'cosines';
              si.needsMeasure = false;
              si.formulaSym = `√(${s1.name}² + ${s2.name}² − 2·${s1.name}·${s2.name}·cos(${fmtAngle(ang)}°))`;
              si.formulaSub = `√(${GEO.fmtDisp(s1.len, 3)}² + ${GEO.fmtDisp(s2.len, 3)}² − 2·${GEO.fmtDisp(s1.len, 3)}·${GEO.fmtDisp(s2.len, 3)}·cos(${fmtAngle(ang)}°)) = ${GEO.fmtDisp(val, 3)} м`;
              improved = true;
              break;
            }
          }
        }
      }
      if (!improved) break;
    }

    // 3) Если гипотенуза / сторона прямоугольного треугольника зависит от известных стен и отрезков стен (subWall),
    // её можно вычислить по т. Пифагора после замера катета — не требуем отдельного замера этой линии!
    for (let pass = 0; pass < diagKeys.length + 1; pass++) {
      let improved = false;
      for (const dk of diagKeys) {
        const si = segMap.get(dk);
        if (si.hasManual || !si.needsMeasure) continue;
        for (const sec of si.sections) {
          if (sec.type !== 'triangle') continue;
          const pts = sec.pts;
          let eIdx = -1;
          for (let i = 0; i < 3; i++) {
            const pa = pts[i], pb = pts[(i + 1) % 3];
            const k = makeSegKey(findOrCreateVirt(pa), findOrCreateVirt(pb));
            if (k === dk) { eIdx = i; break; }
          }
          if (eIdx < 0) continue;
          const opp = pts[(eIdx + 2) % 3];
          const p1 = pts[eIdx], p2 = pts[(eIdx + 1) % 3];
          const ang = angleAtPt(opp, p1, p2);
          if (Math.abs(ang - 90) >= 0.8) continue;

          const sideAvail = (a, b) => {
            const mt = GEO.matchSegment(a, b, polyCtx);
            if (mt.kind === 'wall' || mt.kind === 'diff') return { ok: true, pending: false, len: mt.len, name: mt.name, alt: [] };
            const k = makeSegKey(findOrCreateVirt(a), findOrCreateVirt(b));
            const o = segMap.get(k);
            if (!o) return { ok: false };
            if (o.hasManual || o.method === 'wallComplement' || o.method === 'pythagoras' || o.method === 'cosines') {
              const pDeps = (o.pendingDeps && o.pendingDeps.length) ? o.pendingDeps : [];
              return { ok: true, pending: pDeps.length > 0, len: o.effectiveLen, name: o.baseName, alt: [], deps: pDeps };
            }
            if (o.kind === 'subWall') {
              const alt = o.complementaryNames || [];
              return { ok: true, pending: true, len: o.effectiveLen, name: o.baseName, alt, deps: [alt.length ? `${o.baseName} (или ${alt.join(', ')})` : o.baseName] };
            }
            return { ok: false };
          };

          const s1 = sideAvail(opp, p1), s2 = sideAvail(opp, p2);
          if (s1.ok && s2.ok) {
            const deps = Array.from(new Set([...(s1.deps || []), ...(s2.deps || [])]));
            si.method = 'pythagoras';
            si.needsMeasure = false;
            si.pendingDeps = deps;
            si.formulaSym = `√(${s1.name}² + ${s2.name}²)`;
            si.formulaSub = deps.length > 0
              ? `√(${s1.name}² + ${s2.name}²) ≈ ${GEO.fmtDisp(si.effectiveLen, 3)} м (после замера ${deps.join(', ')})`
              : `√(${GEO.fmtDisp(s1.len, 3)}² + ${GEO.fmtDisp(s2.len, 3)}²) = ${GEO.fmtDisp(si.effectiveLen, 3)} м`;
            improved = true;
            break;
          }
        }
      }
      if (!improved) break;
    }

    return { segMap, virtPoints };
  },
  // Обогащает участок точными формулами и этапами вычисления из входных данных
  enrichSectionWithInputs(sec, polyCtx, decompMode, segCtx, mbLookup, customMeasures = []) {
    const steps = [];
    const helpers = [];
    const sectionSegInfos = [];
    const cmList = Array.isArray(customMeasures) ? customMeasures.filter(cm => cm && cm.p1 && cm.p2 && Number.isFinite(cm.len) && cm.len > 0.001) : [];

    const ptOnSeg = (pt, a, b, tol = 0.03) => {
      const len = GEO.dist(a, b);
      if (len < 1e-6) return false;
      const pr = GEO.projectOntoLine(pt, a, b);
      return pr.dist <= tol && pr.t >= -0.02 && pr.t <= 1.02;
    };
    const isPerpToSeg = (p, q, a, b) => {
      const dl = GEO.dist(p, q), sl = GEO.dist(a, b);
      if (dl < 0.005 || sl < 0.005) return false;
      const dot = Math.abs(((q.x - p.x) * (b.x - a.x) + (q.y - p.y) * (b.y - a.y)) / (dl * sl));
      return dot < 0.035; // ≈ 2°
    };
    const findCustomHeight = (baseA, baseB, topA, topB) => {
      for (const cm of cmList) {
        if (!isPerpToSeg(cm.p1, cm.p2, baseA, baseB)) continue;
        if (ptOnSeg(cm.p1, baseA, baseB) && ptOnSeg(cm.p2, topA, topB)) {
          return { cm, foot: cm.p1, top: cm.p2 };
        }
        if (ptOnSeg(cm.p2, baseA, baseB) && ptOnSeg(cm.p1, topA, topB)) {
          return { cm, foot: cm.p2, top: cm.p1 };
        }
      }
      return null;
    };
    const findCustomAltitude = (apex, baseA, baseB) => {
      for (const cm of cmList) {
        if (!isPerpToSeg(cm.p1, cm.p2, baseA, baseB)) continue;
        if (GEO.dist(cm.p1, apex) < 0.03 && ptOnSeg(cm.p2, baseA, baseB)) {
          return { cm, foot: cm.p2, top: apex };
        }
        if (GEO.dist(cm.p2, apex) < 0.03 && ptOnSeg(cm.p1, baseA, baseB)) {
          return { cm, foot: cm.p1, top: apex };
        }
      }
      return null;
    };

    // Подбирает минимальное число знаков, чтобы формула давала точную площадь (приоритет 3 знака = 1 мм)
    const pickVerified = (builder, targetArea) => {
      const decOrder = [3, 4, 5];
      let fallback = null;
      for (const d of decOrder) {
        const obj = builder(d);
        const clean = sanitizeCopyExpr(obj.copyExpr);
        const ev = Math.abs(safeEvalMath(clean));
        const res = { ...obj, copyExpr: clean, evalArea: Number.isFinite(ev) ? ev : targetArea, usedDec: d };
        if (!fallback) fallback = res;
        if (d === 3 && Math.abs(res.evalArea - targetArea) <= Math.max(0.002, targetArea * 0.0015)) return res;
        if (d > 3 && Math.abs(res.evalArea - targetArea) <= 0.0005) return res;
      }
      return fallback;
    };

    const resolveSeg = (pa, pb) => {
      const matched = GEO.matchSegment(pa, pb, polyCtx);
      const vpA = (pa.vIdx < 0 && segCtx) ? segCtx.virtPoints.find(v => Math.hypot(v.x - pa.x, v.y - pa.y) < 2e-3) : null;
      const vpB = (pb.vIdx < 0 && segCtx) ? segCtx.virtPoints.find(v => Math.hypot(v.x - pb.x, v.y - pb.y) < 2e-3) : null;
      const tokA = pa.vIdx >= 0 ? `v${pa.vIdx}` : (vpA ? vpA.tok : null);
      const tokB = pb.vIdx >= 0 ? `v${pb.vIdx}` : (vpB ? vpB.tok : null);
      let segInfo = null;
      if (segCtx && tokA && tokB && tokA !== tokB) {
        const key = (pa.vIdx >= 0 && pb.vIdx >= 0) ? `pair_${Math.min(pa.vIdx, pb.vIdx)}_${Math.max(pa.vIdx, pb.vIdx)}` : `seg_${[tokA, tokB].sort().join('_')}`;
        segInfo = segCtx.segMap.get(key) || null;
      }
      if (segInfo && !sectionSegInfos.includes(segInfo)) sectionSegInfos.push(segInfo);
      const len = segInfo ? segInfo.effectiveLen : matched.len;
      const name = segInfo ? segInfo.baseName : matched.name;
      const isManual = segInfo ? segInfo.hasManual : false;
      const isDiag = matched.kind === 'diag' && (!segInfo || segInfo.kind === 'triDiag' || segInfo.kind === 'sliceLine');
      return { ...matched, len, name, isManual, isDiag, segInfo, pa, pb };
    };

    const describeSeg = (siOrEdge) => {
      const e = ('kind' in siOrEdge || 'segInfo' in siOrEdge) ? siOrEdge : { segInfo: siOrEdge };
      const si = e.segInfo || null;
      if (!si) {
        if (e.kind === 'wall') return e.isFict ? 'фиктивный размер стены' : 'входная стена';
        if (e.kind === 'diff') return `из стен: ${e.formulaSym}`;
        return 'с чертежа';
      }
      if (si.hasManual) return 'ручной замер';
      if (si.method === 'wallComplement') return `вычислено: ${si.derivedSym || si.formulaSym}`;
      if (si.method === 'pythagoras') {
        return si.pendingDeps && si.pendingDeps.length
          ? `вычисл. по т. Пифагора: ${si.formulaSym}`
          : 'обяз. расч., т. Пифагора';
      }
      if (si.kind === 'subWall') {
        const alt = si.complementaryNames.length > 0 ? ` или ${si.complementaryNames.join(', ')}` : '';
        return `часть стены ${si.parentWallLabel} — обяз. замер${alt}`;
      }
      if (si.kind === 'sliceLine') return 'линия разбиения — обяз. замер на чертеже';
      if (si.method === 'cosines') return 'обяз. расч., т. косинусов';
      return 'обяз. замер рулеткой';
    };

    // --- А. Прямоугольник / квадрат ---
    if (sec.type === 'rect') {
      const eW = resolveSeg(sec.pts[0], sec.pts[1]);
      const eH = resolveSeg(sec.pts[1], sec.pts[2]);
      const w = eW.len, h = eH.len, areaR = w * h;
      const isSq = Math.abs(w - h) < 0.005;
      const built = pickVerified((d) => ({
        sym: isSq ? 'S = a²' : 'S = a · b',
        copyExpr: isSq ? `${GEO.fmtSmart(w, d)} * ${GEO.fmtSmart(w, d)}` : `${GEO.fmtSmart(w, d)} * ${GEO.fmtSmart(h, d)}`,
        subBody: isSq ? `${GEO.fmtDisp(w, d)}²` : `${GEO.fmtDisp(w, d)} · ${GEO.fmtDisp(h, d)}`,
      }), areaR);
      steps.push(`a = ${eW.name} = ${GEO.fmtDisp(w, built.usedDec)} м (${describeSeg(eW)})`);
      steps.push(`b = ${eH.name} = ${GEO.fmtDisp(h, built.usedDec)} м (${describeSeg(eH)})`);
      helpers.push({ type: 'rightAngle', at: sec.pts[0], p1: sec.pts[1], p2: sec.pts[3] });
      helpers.push({ type: 'sideLabel', p1: sec.pts[0], p2: sec.pts[1], text: `a=${eW.isFict ? '~' : ''}${GEO.fmtDisp(w, 3)}` });
      helpers.push({ type: 'sideLabel', p1: sec.pts[1], p2: sec.pts[2], text: `b=${eH.isFict ? '~' : ''}${GEO.fmtDisp(h, 3)}` });
      const finalEval = Math.abs(built.evalArea - areaR) > 0.0005 ? built.evalArea : areaR;
      return {
        ...sec, area: areaR, displayArea: areaR,
        hasFict: eW.isFict || eH.isFict, hasManualBase: eW.isManual || eH.isManual,
        manualBaseInfo: null, internalDiagInfos: sectionSegInfos,
        formulaSym: built.sym, formulaSub: `S = ${built.subBody} = ${GEO.fmtDisp(finalEval, 3)} м²`,
        copyExpr: built.copyExpr, steps, helpers, altFormula: '',
      };
    }

    // --- Б. Трапеция / параллелограмм (БЕЗ sin и cos, высота по теореме Пифагора!) ---
    if (sec.type === 'trapezoid' || sec.type === 'parallelogram') {
      const bl = sec.pts[0], br = sec.pts[1], tr = sec.pts[2], tl = sec.pts[3];
      const eBot = resolveSeg(bl, br);
      const eTop = resolveSeg(tl, tr);
      const eLeft = resolveSeg(bl, tl);
      const eRight = resolveSeg(br, tr);

      // Определяем, нужно ли внутреннее основание (например GD) как интерактивный замер
      const botIsDirectWall = eBot.kind === 'wall';
      const botKey = (bl.vIdx >= 0 && br.vIdx >= 0) ? `pair_${Math.min(bl.vIdx, br.vIdx)}_${Math.max(bl.vIdx, br.vIdx)}` : null;
      const botName = (bl.vIdx >= 0 && br.vIdx >= 0) ? `${vertexLabel(Math.min(bl.vIdx, br.vIdx))}${vertexLabel(Math.max(bl.vIdx, br.vIdx))}` : eBot.name;
      const manualBaseVal = (botKey && mbLookup && Number.isFinite(mbLookup[botKey]) && mbLookup[botKey] > 0.001) ? mbLookup[botKey] : null;
      const hasManualBase = manualBaseVal !== null;
      const derivedBotLen = eBot.len;
      const effBotLen = hasManualBase ? manualBaseVal : derivedBotLen;

      let manualBaseInfo = null;
      if (!botIsDirectWall && botKey) {
        manualBaseInfo = {
          key: botKey, baseName: botName, kind: 'trapBase',
          p1: { x: bl.x, y: bl.y }, p2: { x: br.x, y: br.y },
          geomLen: GEO.dist(bl, br), derivedLen: derivedBotLen,
          derivedLabel: eBot.kind === 'diff' ? `из стен (${eBot.formulaSym})` : 'по чертежу',
          hasManual: hasManualBase, manualVal: manualBaseVal,
          effectiveLen: effBotLen,
          method: hasManualBase ? 'manual' : (eBot.kind === 'diff' ? 'diff' : 'geom'),
        };
      }

      const a = effBotLen, b = eTop.len;
      const c1 = eLeft.len, c2 = eRight.len;
      const isIsosceles = Math.abs(c1 - c2) < 0.008;
      const baseGeomLen = GEO.dist(bl, br) || 1;
      const bux = (br.x - bl.x) / baseGeomLen, buy = (br.y - bl.y) / baseGeomLen;
      const projL = (tl.x - bl.x) * bux + (tl.y - bl.y) * buy;
      const projR = (br.x - tr.x) * bux + (br.y - tr.y) * buy;
      const x1Geom = Math.abs(projL);
      const x2Geom = Math.abs(projR);
      const footL = { x: bl.x + bux * projL, y: bl.y + buy * projL };
      const footR = { x: br.x - bux * projR, y: br.y - buy * projR };
      const geomH = Math.abs(GEO.cross(bl, br, tl)) / baseGeomLen;
      let h = geomH;
      let hExprSym = '', hExprDisp = '', hExprCopy = '';
      let geomInvalid = false;

      const customH = findCustomHeight(bl, br, tl, tr);

      if (sec.type === 'parallelogram') {
        if (customH) {
          h = customH.cm.len;
          const areaP = a * h;
          const built = pickVerified((d) => ({
            sym: 'S = a · h',
            copyExpr: `${GEO.fmtSmart(a, d)} * ${GEO.fmtSmart(h, d)}`,
            subBody: `${GEO.fmtDisp(a, d)} · ${GEO.fmtDisp(h, d)}`,
          }), areaP);
          steps.push(`a = ${botName} = ${GEO.fmtDisp(a, built.usedDec)} м (${hasManualBase ? 'ручной замер' : describeSeg(eBot)})`);
          steps.push(`h = ${GEO.fmtDisp(h, built.usedDec)} м (доп. замер: ${customH.cm.label})`);
          helpers.push({ type: 'rightAngle', at: customH.foot, p1: customH.top, p2: GEO.dist(customH.foot, br) >= GEO.dist(customH.foot, bl) ? br : bl });
          const finalEval = Math.abs(built.evalArea - areaP) > 0.0005 ? built.evalArea : areaP;
          return {
            ...sec, area: areaP, displayArea: areaP,
            hasFict: eBot.isFict, hasManualBase: true,
            usedCustomMeasureIds: [customH.cm.id],
            manualBaseInfo, internalDiagInfos: sectionSegInfos,
            formulaSym: 'S = a · h', formulaSub: `S = ${built.subBody} = ${GEO.fmtDisp(finalEval, 3)} м²`,
            copyExpr: built.copyExpr, steps, helpers, altFormula: '',
          };
        }
        const dx = x1Geom;
        h = Math.sqrt(Math.max(0, c1 * c1 - dx * dx));
        const built = pickVerified((d) => ({
          sym: 'S = a · h',
          copyExpr: `${GEO.fmtSmart(a, d)} * sqrt(${GEO.fmtSmart(c1, d)}*${GEO.fmtSmart(c1, d)} - ${GEO.fmtSmart(dx, d)}*${GEO.fmtSmart(dx, d)})`,
          subBody: `${GEO.fmtDisp(a, d)} · √(${GEO.fmtDisp(c1, d)}² − ${GEO.fmtDisp(dx, d)}²)`,
        }), a * h);
        steps.push(`a = ${botName} = ${GEO.fmtDisp(a, built.usedDec)} м (${hasManualBase ? 'ручной замер' : describeSeg(eBot)})`);
        steps.push(`c = ${eLeft.name} = ${GEO.fmtDisp(c1, built.usedDec)} м (${describeSeg(eLeft)})`);
        steps.push(`x = ${GEO.fmtDisp(dx, built.usedDec)} м (смещение), h = √(c² − x²) = ${GEO.fmtDisp(h, built.usedDec)} м`);
        helpers.push({ type: 'height', p1: tl, p2: footL, text: `h=${GEO.fmtDisp(h, 3)}` });
        helpers.push({ type: 'rightAngle', at: footL, p1: tl, p2: br });
        const finalEval = Math.abs(built.evalArea - a * h) > 0.0005 ? built.evalArea : a * h;
        return {
          ...sec, area: a * h, displayArea: a * h,
          hasFict: eBot.isFict || eLeft.isFict, hasManualBase,
          manualBaseInfo, internalDiagInfos: sectionSegInfos,
          formulaSym: 'S = a · h', formulaSub: `S = ${built.subBody} = ${GEO.fmtDisp(finalEval, 3)} м²`,
          copyExpr: built.copyExpr, steps, helpers, altFormula: '',
        };
      }

      // Для трапеции: если пользователь нанёс прямой замер высоты ⊥ между основаниями — считаем напрямую по S = 0,5·(a+b)·h!
      if (customH) {
        h = customH.cm.len;
        const areaR = 0.5 * (a + b) * h;
        const built = pickVerified((d) => ({
          sym: 'S = 0,5 · (a + b) · h',
          copyExpr: `0.5 * (${GEO.fmtSmart(a, d)} + ${GEO.fmtSmart(b, d)}) * ${GEO.fmtSmart(h, d)}`,
          subBody: `0,5 · (${GEO.fmtDisp(a, d)} + ${GEO.fmtDisp(b, d)}) · ${GEO.fmtDisp(h, d)}`,
        }), areaR);
        steps.push(`b = ${eTop.name} = ${GEO.fmtDisp(b, built.usedDec)} м (${describeSeg(eTop)})`);
        steps.push(`a = ${botName} = ${GEO.fmtDisp(a, built.usedDec)} м (${hasManualBase ? 'ручной замер' : (eBot.kind === 'diff' ? `из стен: ${eBot.formulaSym}` : describeSeg(eBot))})`);
        steps.push(`h = ${GEO.fmtDisp(h, built.usedDec)} м (доп. замер: ${customH.cm.label})`);
        helpers.push({ type: 'rightAngle', at: customH.foot, p1: customH.top, p2: GEO.dist(customH.foot, br) >= GEO.dist(customH.foot, bl) ? br : bl });
        const finalEval = Math.abs(built.evalArea - areaR) > 0.0005 ? built.evalArea : areaR;
        return {
          ...sec, area: areaR, displayArea: areaR, geomInvalid: false,
          hasFict: eBot.isFict || eTop.isFict,
          hasManualBase: true,
          usedCustomMeasureIds: [customH.cm.id],
          manualBaseInfo, internalDiagInfos: sectionSegInfos,
          formulaSym: 'S = 0,5 · (a + b) · h',
          formulaSub: `S = ${built.subBody} = ${GEO.fmtDisp(finalEval, 3)} м²`,
          copyExpr: built.copyExpr,
          steps, helpers,
          altFormula: manualBaseInfo && !hasManualBase
            ? `Нажмите на «↔ ${botName}» на чертеже, чтобы ввести ручной замер основания.`
            : `Использован прямой замер высоты (${customH.cm.label}) вместо расчёта через боковые стороны.`,
        };
      }

      // Для трапеции: x1 вычисляем БЕЗ sin/cos
      let x1 = 0, x2 = 0, xFormulaText = '';
      const diff = a - b;

      if (Math.abs(x1Geom) < 0.006 && c1 > 0) {
        // Прямоугольная трапеция слева
        x1 = 0; x2 = Math.abs(diff);
        h = c1;
        hExprSym = 'h = c₁';
        xFormulaText = `прямоугольная трапеция, высота равна ${eLeft.name}`;
      } else if (Math.abs(x2Geom) < 0.006 && c2 > 0) {
        // Прямоугольная трапеция справа
        x2 = 0; x1 = Math.abs(diff);
        h = c2;
        hExprSym = 'h = c₂';
        xFormulaText = `прямоугольная трапеция, высота равна ${eRight.name}`;
      } else if (Math.abs(diff) <= 0.005) {
        // Равные параллельные основания (параллелограмм): проекция x₁ берётся из смещения боковой стороны, а не (a−b)/2 = 0
        x1 = x1Geom; x2 = x2Geom;
        const h2 = c1 * c1 - x1 * x1;
        if (h2 < -1e-4) { geomInvalid = true; h = 0; }
        else h = Math.sqrt(Math.max(0, h2));
        xFormulaText = `x₁ = ${GEO.fmtDisp(x1, 3)} м (смещение боковой стороны)`;
      } else if (isIsosceles) {
        x1 = Math.abs(diff) * 0.5;
        x2 = x1;
        if (c1 <= x1 + 1e-4) { geomInvalid = true; h = 0; }
        else h = Math.sqrt(c1 * c1 - x1 * x1);
        xFormulaText = `x₁ = x₂ = (|a − b|) / 2 = ${GEO.fmtDisp(x1, 3)} м`;
      } else if (Math.abs(diff) > 0.005) {
        // Общая трапеция по 4 сторонам (теорема Пифагора!)
        x1 = (diff * diff + c1 * c1 - c2 * c2) / (2 * diff);
        const h2 = c1 * c1 - x1 * x1;
        if (h2 < -1e-4) { geomInvalid = true; h = 0; }
        else h = Math.sqrt(Math.max(0, h2));
        x2 = Math.abs(diff) - Math.abs(x1);
        xFormulaText = `x₁ = ((a−b)² + c₁² − c₂²) / (2·(a−b)) = ${GEO.fmtDisp(Math.abs(x1), 3)} м`;
      } else {
        x1 = x1Geom; x2 = x2Geom; h = geomH;
        xFormulaText = `x₁ = ${GEO.fmtDisp(x1, 3)} м`;
      }

      const areaR = geomInvalid ? 0 : 0.5 * (a + b) * h;
      const built = geomInvalid ? { copyExpr: '0', subBody: '', evalArea: 0, usedDec: 3 } : pickVerified((d) => {
        const aC = GEO.fmtSmart(a, d), bC = GEO.fmtSmart(b, d), c1C = GEO.fmtSmart(c1, d), c2C = GEO.fmtSmart(c2, d);
        const aD = GEO.fmtDisp(a, d), bD = GEO.fmtDisp(b, d), c1D = GEO.fmtDisp(c1, d), c2D = GEO.fmtDisp(c2, d);
        if (hExprSym === 'h = c₁') {
          return {
            sym: 'S = 0,5 · (a + b) · h',
            copyExpr: `0.5 * (${aC} + ${bC}) * ${c1C}`,
            subBody: `0,5 · (${aD} + ${bD}) · ${c1D}`,
          };
        }
        if (hExprSym === 'h = c₂') {
          return {
            sym: 'S = 0,5 · (a + b) · h',
            copyExpr: `0.5 * (${aC} + ${bC}) * ${c2C}`,
            subBody: `0,5 · (${aD} + ${bD}) · ${c2D}`,
          };
        }
        if (isIsosceles && Math.abs(diff) > 0.005) {
          return {
            sym: 'S = 0,5 · (a + b) · h',
            copyExpr: `0.5 * (${aC} + ${bC}) * sqrt(${c1C}*${c1C} - ((${aC}-${bC})/2)*((${aC}-${bC})/2))`,
            subBody: `0,5 · (${aD} + ${bD}) · √(${c1D}² − ((${aD} − ${bD})/2)²)`,
          };
        }
        const xD = GEO.fmtDisp(Math.abs(x1), d);
        const xC = GEO.fmtSmart(Math.abs(x1), d);
        return {
          sym: 'S = 0,5 · (a + b) · h',
          copyExpr: `0.5 * (${aC} + ${bC}) * sqrt(${c1C}*${c1C} - (${xC})*(${xC}))`,
          subBody: `0,5 · (${aD} + ${bD}) · √(${c1D}² − ${xD}²)`,
        };
      }, areaR);

      steps.push(`b = ${eTop.name} = ${GEO.fmtDisp(b, built.usedDec)} м (${describeSeg(eTop)})`);
      steps.push(`a = ${botName} = ${GEO.fmtDisp(a, built.usedDec)} м (${hasManualBase ? 'ручной замер' : (eBot.kind === 'diff' ? `из стен: ${eBot.formulaSym}` : describeSeg(eBot))})`);
      steps.push(`c₁ = ${eLeft.name} = ${GEO.fmtDisp(c1, built.usedDec)} м (${describeSeg(eLeft)})`);
      if (!isIsosceles || eRight.isManual) {
        steps.push(`c₂ = ${eRight.name} = ${GEO.fmtDisp(c2, built.usedDec)} м (${describeSeg(eRight)})`);
      }
      if (xFormulaText) steps.push(xFormulaText);
      if (!geomInvalid && !hExprSym) {
        steps.push(`h = √(${eLeft.name}² − x₁²) = √(${GEO.fmtDisp(c1, built.usedDec)}² − ${GEO.fmtDisp(Math.abs(x1), built.usedDec)}²) = ${GEO.fmtDisp(h, 3)} м (теорема Пифагора)`);
      } else if (!geomInvalid) {
        steps.push(`${hExprSym} = ${GEO.fmtDisp(h, 3)} м`);
      }

      // Вспомогательная графика: показываем только ту высоту и проекцию, которые участвуют в формуле!
      if (hExprSym === 'h = c₁') {
        helpers.push({ type: 'rightAngle', at: bl, p1: tl, p2: br });
      } else if (hExprSym === 'h = c₂') {
        helpers.push({ type: 'rightAngle', at: br, p1: tr, p2: bl });
      } else if (x1Geom > 0.01) {
        helpers.push({ type: 'height', p1: tl, p2: footL, text: `h=${GEO.fmtDisp(h, 3)}` });
        helpers.push({ type: 'rightAngle', at: footL, p1: tl, p2: br });
        helpers.push({ type: 'projLabel', p1: bl, p2: footL, text: `x₁=${GEO.fmtDisp(Math.abs(x1), 3)}` });
      } else if (x2Geom > 0.01) {
        helpers.push({ type: 'height', p1: tr, p2: footR, text: `h=${GEO.fmtDisp(h, 3)}` });
        helpers.push({ type: 'rightAngle', at: footR, p1: tr, p2: bl });
        helpers.push({ type: 'projLabel', p1: footR, p2: br, text: `x₂=${GEO.fmtDisp(Math.abs(x2), 3)}` });
      }

      const finalEval = Math.abs(built.evalArea - areaR) > 0.0005 ? built.evalArea : areaR;
      let altFormula = '';
      if (geomInvalid) {
        altFormula = `Невозможно построить трапецию с замером ${botName} = ${GEO.fmtDisp(a, 3)} м (боковая сторона короче проекции).`;
      } else if (manualBaseInfo && !hasManualBase) {
        altFormula = `Нажмите на «↔ ${botName}» на чертеже, чтобы ввести ручной замер основания.`;
      } else if (Math.abs(built.evalArea - areaR) > 0.0005) {
        altFormula = `Разница ${GEO.fmtDisp(Math.abs(built.evalArea - areaR), 3)} м² связана с округлением сторон до 1 мм.`;
      }

      return {
        ...sec, area: areaR, displayArea: areaR, geomInvalid,
        hasFict: eBot.isFict || eTop.isFict || eLeft.isFict || eRight.isFict,
        hasManualBase: hasManualBase || eTop.isManual || eLeft.isManual || eRight.isManual,
        manualBaseInfo, internalDiagInfos: sectionSegInfos,
        formulaSym: 'S = 0,5 · (a + b) · h',
        formulaSub: geomInvalid ? `S = невозможно (проверьте замер ${botName})` : `S = ${built.subBody} = ${GEO.fmtDisp(finalEval, 3)} м²`,
        copyExpr: geomInvalid ? '0' : built.copyExpr,
        steps, helpers, altFormula,
      };
    }

    // --- В. Полоса Гаусса ---
    if (sec.type === 'gauss') {
      const isNeg = sec.signedArea < 0;
      const signStr = isNeg ? '−' : '+';
      const copySign = isNeg ? '-' : '';
      const w = sec.dx, h1 = sec.h1, h2 = sec.h2;
      const eWall = resolveSeg(sec.p, sec.q);
      if (sec.gaussKind === 'rect') {
        const areaR = Math.abs(sec.signedArea);
        const built = pickVerified((d) => ({
          sym: `S = ${signStr}h · Δx`,
          copyExpr: `${copySign}(${GEO.fmtSmart(h1, d)} * ${GEO.fmtSmart(w, d)})`,
          subBody: `${signStr}${GEO.fmtDisp(h1, d)} · ${GEO.fmtDisp(w, d)}`,
        }), areaR);
        steps.push(`Горизонтальный отрезок ${eWall.name} (${describeSeg(eWall)})`);
        steps.push(`h = y − y₀ = ${GEO.fmtDisp(h1, built.usedDec)} м, Δx = ${GEO.fmtDisp(w, built.usedDec)} м`);
        return {
          ...sec, area: areaR, displayArea: sec.signedArea,
          hasFict: eWall.isFict, hasManualBase: false,
          manualBaseInfo: null, internalDiagInfos: [],
          formulaSym: built.sym, formulaSub: `S = ${built.subBody} = ${signStr}${GEO.fmtDisp(areaR, 3)} м²`,
          copyExpr: built.copyExpr, steps, helpers: [], altFormula: '',
        };
      } else if (sec.gaussKind === 'tri') {
        const hMax = Math.max(h1, h2);
        const areaR = Math.abs(sec.signedArea);
        const built = pickVerified((d) => ({
          sym: `S = ${signStr}0,5 · h · Δx`,
          copyExpr: `${copySign}(0.5 * ${GEO.fmtSmart(hMax, d)} * ${GEO.fmtSmart(w, d)})`,
          subBody: `${signStr}0,5 · ${GEO.fmtDisp(hMax, d)} · ${GEO.fmtDisp(w, d)}`,
        }), areaR);
        steps.push(`Отрезок ${eWall.name} касается базовой линии y₀ (${describeSeg(eWall)})`);
        steps.push(`h = ${GEO.fmtDisp(hMax, built.usedDec)} м, Δx = ${GEO.fmtDisp(w, built.usedDec)} м`);
        return {
          ...sec, area: areaR, displayArea: sec.signedArea,
          hasFict: eWall.isFict, hasManualBase: false,
          manualBaseInfo: null, internalDiagInfos: [],
          formulaSym: built.sym, formulaSub: `S = ${built.subBody} = ${signStr}${GEO.fmtDisp(areaR, 3)} м²`,
          copyExpr: built.copyExpr, steps, helpers: [], altFormula: '',
        };
      } else {
        const areaR = Math.abs(sec.signedArea);
        const built = pickVerified((d) => ({
          sym: `S = ${signStr}0,5 · (h₁ + h₂) · Δx`,
          copyExpr: `${copySign}(0.5 * (${GEO.fmtSmart(h1, d)} + ${GEO.fmtSmart(h2, d)}) * ${GEO.fmtSmart(w, d)})`,
          subBody: `${signStr}0,5 · (${GEO.fmtDisp(h1, d)} + ${GEO.fmtDisp(h2, d)}) · ${GEO.fmtDisp(w, d)}`,
        }), areaR);
        steps.push(`Наклонный отрезок ${eWall.name} (${describeSeg(eWall)})`);
        steps.push(`h₁ = ${GEO.fmtDisp(h1, built.usedDec)} м, h₂ = ${GEO.fmtDisp(h2, built.usedDec)} м, Δx = ${GEO.fmtDisp(w, built.usedDec)} м`);
        return {
          ...sec, area: areaR, displayArea: sec.signedArea,
          hasFict: eWall.isFict, hasManualBase: false,
          manualBaseInfo: null, internalDiagInfos: [],
          formulaSym: built.sym, formulaSub: `S = ${built.subBody} = ${signStr}${GEO.fmtDisp(areaR, 3)} м²`,
          copyExpr: built.copyExpr, steps, helpers: [], altFormula: '',
        };
      }
    }

    // --- Г. Треугольник (ПРИОРИТЕТ: прямоугольный 0,5·a·b → 0,5·a·b·sin(γ) → Герон с диагональю) ---
    const p0 = sec.pts[0], p1 = sec.pts[1], p2 = sec.pts[2];
    const edgesInfo = [resolveSeg(p0, p1), resolveSeg(p1, p2), resolveSeg(p2, p0)];
    const angleAtCorner = (vtx, q1, q2) => {
      const v1x = q1.x - vtx.x, v1y = q1.y - vtx.y, v2x = q2.x - vtx.x, v2y = q2.y - vtx.y;
      const l1 = Math.hypot(v1x, v1y), l2 = Math.hypot(v2x, v2y);
      if (l1 < 1e-6 || l2 < 1e-6) return 0;
      return (Math.acos(Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / (l1 * l2)))) * 180) / Math.PI;
    };
    const getPtName = (pt) => {
      if (pt.vIdx >= 0) return vertexLabel(pt.vIdx);
      for (const ei of edgesInfo) {
        const si = ei.segInfo;
        if (!si) continue;
        if (Math.hypot(si.mA.x - pt.x, si.mA.y - pt.y) < 3e-3) return si.mA.label;
        if (Math.hypot(si.mB.x - pt.x, si.mB.y - pt.y) < 3e-3) return si.mB.label;
      }
      return 'T';
    };
    const isKnownEdge = (e) => e.kind === 'wall' || e.kind === 'diff' || e.isManual || (e.segInfo && e.segInfo.method === 'wallComplement');

    // Сначала ВСЕГДА проверяем прямой угол (90°), даже если катет — часть стены (T₁E) или линия разбиения!
    const triPts = [p0, p1, p2];
    let rtIdx = -1;
    for (let ci = 0; ci < 3; ci++) {
      const cAng = angleAtCorner(triPts[ci], triPts[(ci + 1) % 3], triPts[(ci + 2) % 3]);
      if (Math.abs(cAng - 90) < 0.8) { rtIdx = ci; break; }
    }

    if (rtIdx >= 0) {
      const corner = triPts[rtIdx];
      const otherA = triPts[(rtIdx + 1) % 3];
      const otherB = triPts[(rtIdx + 2) % 3];
      const legA = edgesInfo[rtIdx];
      const legB = edgesInfo[(rtIdx + 2) % 3];
      const hyp = edgesInfo[(rtIdx + 1) % 3];
      const cornerName = getPtName(corner);

      // 1) Стандартный прямоугольный треугольник: S = 0,5 · a · b
      if (!hyp.isManual) {
        const a = legA.len, b = legB.len, areaR = 0.5 * a * b;
        const built = pickVerified((d) => ({
          sym: 'S = 0,5 · a · b',
          copyExpr: `0.5 * ${GEO.fmtSmart(a, d)} * ${GEO.fmtSmart(b, d)}`,
          subBody: `0,5 · ${GEO.fmtDisp(a, d)} · ${GEO.fmtDisp(b, d)}`,
        }), areaR);
        steps.push(`a = ${legA.name} = ${GEO.fmtDisp(a, built.usedDec)} м (${describeSeg(legA)})`);
        steps.push(`b = ${legB.name} = ${GEO.fmtDisp(b, built.usedDec)} м (${describeSeg(legB)})`);
        steps.push(`∠${cornerName} = 90° (прямоугольный треугольник — гипотенуза ${hyp.name} не нужна для площади Δ)`);
        if (hyp.segInfo && ['pythagoras', 'cosines'].includes(hyp.segInfo.method)) {
          const hypRole = hyp.segInfo.kind === 'sliceLine' ? 'линия разбиения' : 'диагональ';
          steps.push(`↳ ${hypRole} ${hyp.name} [обяз. расч. для соседнего участка]: ${hyp.segInfo.formulaSub}`);
        }
        helpers.push({ type: 'rightAngle', at: corner, p1: otherA, p2: otherB });
        helpers.push({ type: 'sideLabel', p1: legA.pa, p2: legA.pb, text: `a=${legA.isFict ? '~' : ''}${GEO.fmtDisp(a, 3)}` });
        helpers.push({ type: 'sideLabel', p1: legB.pa, p2: legB.pb, text: `b=${legB.isFict ? '~' : ''}${GEO.fmtDisp(b, 3)}` });
        if (hyp.segInfo && hyp.segInfo.kind === 'triDiag') helpers.push({ type: 'diagHighlight', p1: hyp.pa, p2: hyp.pb });

        const needLegNames = [legA, legB].filter(e => e.segInfo && e.segInfo.needsMeasure).map(e => e.segInfo.baseName);
        const altMsg = needLegNames.length > 0
          ? `Прямоугольный треугольник: ${needLegNames.length === 1 ? 'нужен замер катета' : 'нужны замеры катетов'} ${needLegNames.join(', ')}${hyp.segInfo ? ` (гипотенуза ${hyp.name} для площади Δ не нужна)` : ''}.`
          : (hyp.segInfo ? `Прямоугольный треугольник: гипотенуза ${hyp.name} = ${GEO.fmtDisp(hyp.len, 3)} м ${hyp.segInfo.method === 'pythagoras' ? 'вычислена по т. Пифагора' : 'не нужна для площади этого Δ'}.` : '');
        const finalEval = Math.abs(built.evalArea - areaR) > 0.0005 ? built.evalArea : areaR;
        return {
          ...sec, area: areaR, displayArea: areaR,
          hasFict: legA.isFict || legB.isFict,
          hasManualBase: legA.isManual || legB.isManual,
          manualBaseInfo: null, internalDiagInfos: sectionSegInfos,
          formulaSym: built.sym, formulaSub: `S = ${built.subBody} = ${GEO.fmtDisp(finalEval, 3)} м²`,
          copyExpr: built.copyExpr, steps, helpers, altFormula: altMsg,
        };
      }

      // 2) Если вручную замерена гипотенуза и только один катет — второй по т. Пифагора
      if (isKnownEdge(legA) !== isKnownEdge(legB)) {
        const knownLeg = isKnownEdge(legA) ? legA : legB;
        const unknownLeg = isKnownEdge(legA) ? legB : legA;
        if (!unknownLeg.isManual) {
          const kLen = knownLeg.len, hLen = hyp.len;
          const geomInvalid = hLen <= kLen + 0.001;
          const uLen = geomInvalid ? 0 : Math.sqrt(hLen * hLen - kLen * kLen);
          const areaRC = 0.5 * kLen * uLen;
          const built = geomInvalid ? { copyExpr: '0', subBody: '', evalArea: 0, usedDec: 3 } : pickVerified((d) => {
            const kC = GEO.fmtSmart(kLen, d), hC = GEO.fmtSmart(hLen, d);
            const kD = GEO.fmtDisp(kLen, d), hD = GEO.fmtDisp(hLen, d);
            return {
              sym: 'S = 0,5 · a · √(c² − a²)',
              copyExpr: `0.5 * ${kC} * sqrt(${hC}*${hC} - ${kC}*${kC})`,
              subBody: `0,5 · ${kD} · √(${hD}² − ${kD}²)`,
            };
          }, areaRC);
          steps.push(`a = ${knownLeg.name} = ${GEO.fmtDisp(kLen, built.usedDec)} м (${describeSeg(knownLeg)})`);
          steps.push(`c = ${hyp.name} = ${GEO.fmtDisp(hLen, built.usedDec)} м (${describeSeg(hyp)})`);
          steps.push(`∠${cornerName} = 90° (прямоугольный треугольник)`);
          if (!geomInvalid) {
            steps.push(`b = ${unknownLeg.name} = √(${hyp.name}² − ${knownLeg.name}²) = ${GEO.fmtDisp(uLen, built.usedDec)} м (теорема Пифагора)`);
          }
          helpers.push({ type: 'rightAngle', at: corner, p1: otherA, p2: otherB });
          helpers.push({ type: 'sideLabel', p1: knownLeg.pa, p2: knownLeg.pb, text: `a=${knownLeg.isFict ? '~' : ''}${GEO.fmtDisp(kLen, 3)}` });
          helpers.push({ type: 'diagHighlight', p1: hyp.pa, p2: hyp.pb });
          const finalEval = Math.abs(built.evalArea - areaRC) > 0.0005 ? built.evalArea : areaRC;
          return {
            ...sec, area: areaRC, displayArea: areaRC, geomInvalid,
            hasFict: knownLeg.isFict || hyp.isFict, hasManualBase: true,
            manualBaseInfo: null, internalDiagInfos: sectionSegInfos,
            formulaSym: 'S = 0,5 · a · √(c² − a²)',
            formulaSub: geomInvalid
              ? `S = невозможно (${hyp.name} ≤ ${knownLeg.name})`
              : `S = ${built.subBody} = ${GEO.fmtDisp(finalEval, 3)} м²`,
            copyExpr: geomInvalid ? '0' : built.copyExpr, steps, helpers,
            altFormula: geomInvalid ? `Гипотенуза ${hyp.name} (${GEO.fmtDisp(hLen, 3)} м) должна быть длиннее катета ${knownLeg.name} (${GEO.fmtDisp(kLen, 3)} м).` : '',
          };
        }
      }
    }

    // 2.5) Если пользователь нанёс высоту ⊥ от вершины треугольника на известное основание — считаем по S = 0,5·a·h!
    for (let ci = 0; ci < 3; ci++) {
      const apex = triPts[ci];
      const baseEdge = edgesInfo[(ci + 1) % 3];
      if (!isKnownEdge(baseEdge)) continue;
      const alt = findCustomAltitude(apex, baseEdge.pa, baseEdge.pb);
      if (alt) {
        const a = baseEdge.len, h = alt.cm.len, areaAlt = 0.5 * a * h;
        const built = pickVerified((d) => ({
          sym: 'S = 0,5 · a · h',
          copyExpr: `0.5 * ${GEO.fmtSmart(a, d)} * ${GEO.fmtSmart(h, d)}`,
          subBody: `0,5 · ${GEO.fmtDisp(a, d)} · ${GEO.fmtDisp(h, d)}`,
        }), areaAlt);
        steps.push(`a = ${baseEdge.name} = ${GEO.fmtDisp(a, built.usedDec)} м (${describeSeg(baseEdge)})`);
        steps.push(`h = ${GEO.fmtDisp(h, built.usedDec)} м (доп. замер: ${alt.cm.label})`);
        helpers.push({ type: 'rightAngle', at: alt.foot, p1: alt.top, p2: GEO.dist(alt.foot, baseEdge.pb) >= GEO.dist(alt.foot, baseEdge.pa) ? baseEdge.pb : baseEdge.pa });
        const finalEval = Math.abs(built.evalArea - areaAlt) > 0.0005 ? built.evalArea : areaAlt;
        return {
          ...sec, area: areaAlt, displayArea: areaAlt,
          hasFict: baseEdge.isFict, hasManualBase: true,
          usedCustomMeasureIds: [alt.cm.id],
          manualBaseInfo: null, internalDiagInfos: sectionSegInfos,
          formulaSym: 'S = 0,5 · a · h',
          formulaSub: `S = ${built.subBody} = ${GEO.fmtDisp(finalEval, 3)} м²`,
          copyExpr: built.copyExpr, steps, helpers,
          altFormula: `Использован прямой замер высоты (${alt.cm.label}) вместо формулы Герона / sin(γ).`,
        };
      }
    }

    // 3) В режиме «Авто» при 2 входных стенах и угле между ними — S = 0,5·a·b·sin(γ)
    // (если диагональ НЕ известна вручную или по точной т. Пифагора)
    const hasAnyManualSeg = edgesInfo.some(e => e.isManual);
    const hasKnownPythDiag = edgesInfo.some(e => e.isDiag && e.segInfo && e.segInfo.method === 'pythagoras' && !(e.segInfo.pendingDeps && e.segInfo.pendingDeps.length));
    if (!hasAnyManualSeg && !hasKnownPythDiag && decompMode !== 'triangles') {
      const realEdges = edgesInfo.filter(e => !e.isDiag);
      if (realEdges.length === 2) {
        const eA = realEdges[0], eB = realEdges[1];
        const diagEdge = edgesInfo.find(e => e.isDiag);
        const corner = (eA.pa === eB.pa || eA.pa === eB.pb) ? eA.pa : eA.pb;
        const otherA = (eA.pa === corner) ? eA.pb : eA.pa;
        const otherB = (eB.pa === corner) ? eB.pb : eB.pa;
        const cornerAng = angleAtCorner(corner, otherA, otherB);
        const cornerName = getPtName(corner);
        const a = eA.len, b = eB.len, areaS = 0.5 * a * b * Math.sin((cornerAng * Math.PI) / 180);
        const built = pickVerified((d) => {
          const angDec = d >= 4 ? Math.max(2, d - 1) : 1;
          const angC = GEO.fmtSmart(cornerAng, angDec);
          const angD = GEO.fmtDisp(cornerAng, angDec);
          return {
            sym: 'S = 0,5 · a · b · sin(γ)',
            copyExpr: `0.5 * ${GEO.fmtSmart(a, d)} * ${GEO.fmtSmart(b, d)} * sin(${angC}°)`,
            subBody: `0,5 · ${GEO.fmtDisp(a, d)} · ${GEO.fmtDisp(b, d)} · sin(${angD}°)`,
          };
        }, areaS);
        steps.push(`a = ${eA.name} = ${GEO.fmtDisp(a, built.usedDec)} м (${describeSeg(eA)})`);
        steps.push(`b = ${eB.name} = ${GEO.fmtDisp(b, built.usedDec)} м (${describeSeg(eB)})`);
        steps.push(`γ = ∠${cornerName} = ${fmtAngle(cornerAng)}° (внутренний угол)`);
        if (diagEdge && diagEdge.segInfo) {
          steps.push(`↳ диагональ ${diagEdge.name} не нужна (считаем через sin ∠${cornerName})`);
        }
        helpers.push({ type: 'sideLabel', p1: eA.pa, p2: eA.pb, text: `a=${eA.isFict ? '~' : ''}${GEO.fmtDisp(a, 3)}` });
        helpers.push({ type: 'sideLabel', p1: eB.pa, p2: eB.pb, text: `b=${eB.isFict ? '~' : ''}${GEO.fmtDisp(b, 3)}` });
        const finalEval = Math.abs(built.evalArea - areaS) > 0.0005 ? built.evalArea : areaS;
        return {
          ...sec, area: areaS, displayArea: areaS,
          hasFict: eA.isFict || eB.isFict, hasManualBase: false,
          manualBaseInfo: null, internalDiagInfos: sectionSegInfos,
          formulaSym: built.sym, formulaSub: `S = ${built.subBody} = ${GEO.fmtDisp(finalEval, 3)} м²`,
          copyExpr: built.copyExpr, steps, helpers,
          altFormula: diagEdge ? `Диагональ ${diagEdge.name} отмечена пунктиром — кликните, если хотите заменить sin на замер.` : '',
        };
      }
    }

    // 4) Формула Герона с явным названием каждой диагонали / линии разбиения (НИКАКИХ «сторона 3»!)
    const e0 = edgesInfo[0], e1 = edgesInfo[1], e2 = edgesInfo[2];
    const a = e0.len, b = e1.len, c = e2.len;
    const p = 0.5 * (a + b + c);
    const rad = p * (p - a) * (p - b) * (p - c);
    const geomInvalid = rad < 0;
    const areaH = geomInvalid ? 0 : Math.sqrt(Math.max(0, rad));
    const built = geomInvalid ? { copyExpr: '0', subBody: '', evalArea: 0, usedDec: 3 } : pickVerified((d) => {
      const aC = GEO.fmtSmart(a, d), bC = GEO.fmtSmart(b, d), cC = GEO.fmtSmart(c, d);
      const pVal = 0.5 * (a + b + c);
      const pC = GEO.fmtSmart(pVal, d + 1);
      const aD = GEO.fmtDisp(a, d), bD = GEO.fmtDisp(b, d), cD = GEO.fmtDisp(c, d);
      const pD = GEO.fmtDisp(pVal, d + 1);
      return {
        sym: 'S = √(p · (p − a) · (p − b) · (p − c))',
        copyExpr: `sqrt(${pC} * (${pC}-${aC}) * (${pC}-${bC}) * (${pC}-${cC}))`,
        subBody: `√(${pD} · (${pD}−${aD}) · (${pD}−${bD}) · (${pD}−${cD}))`,
      };
    }, areaH);
    const labelFor = (ei, letter) => {
      const role = ei.segInfo ? (ei.segInfo.kind === 'sliceLine' ? 'линия разбиения ' : (ei.segInfo.kind === 'subWall' ? 'отрезок стены ' : 'диагональ ')) : '';
      return `${letter} = ${role}${ei.name} = ${GEO.fmtDisp(ei.len, built.usedDec)} м [${describeSeg(ei)}]`;
    };
    steps.push(labelFor(e0, 'a'));
    steps.push(labelFor(e1, 'b'));
    steps.push(labelFor(e2, 'c'));
    edgesInfo.forEach(ei => {
      if (ei.segInfo && (ei.segInfo.method === 'pythagoras' || ei.segInfo.method === 'cosines')) {
        steps.push(`↳ ${ei.name}: ${ei.segInfo.formulaSub}`);
      }
      if (ei.segInfo && ei.segInfo.kind === 'triDiag') {
        helpers.push({ type: 'diagHighlight', p1: ei.pa, p2: ei.pb });
      }
    });
    steps.push(`p = (a + b + c) / 2 = (${GEO.fmtDisp(a, built.usedDec)} + ${GEO.fmtDisp(b, built.usedDec)} + ${GEO.fmtDisp(c, built.usedDec)}) / 2 = ${GEO.fmtDisp(p, built.usedDec + 1)} м`);

    const needList = sectionSegInfos.filter(s => s.needsMeasure).map(s => s.baseName);
    const altMsg = geomInvalid
      ? 'Неравенство треугольника нарушено — проверьте ручные замеры!'
      : (needList.length > 0 ? `Нужны замеры на чертеже: ${needList.join(', ')} (отмечены жёлтым пунктиром — кликните для ввода).` : '');
    const finalEval = Math.abs(built.evalArea - areaH) > 0.0005 ? built.evalArea : areaH;
    return {
      ...sec, area: areaH, displayArea: areaH, geomInvalid,
      hasFict: edgesInfo.some(e => e.isFict),
      hasManualBase: hasAnyManualSeg,
      manualBaseInfo: null, internalDiagInfos: sectionSegInfos,
      formulaSym: 'S = √(p · (p − a) · (p − b) · (p − c))',
      formulaSub: geomInvalid ? 'S = невозможно (проверьте длины сторон)' : `S = ${built.subBody} = ${GEO.fmtDisp(finalEval, 3)} м²`,
      copyExpr: geomInvalid ? '0' : built.copyExpr,
      steps, helpers, altFormula: altMsg,
    };
  },
};
