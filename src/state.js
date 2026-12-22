// ==================== СОСТОЯНИЕ ПРИЛОЖЕНИЯ ====================
export const state = {
  points: [],
  edges: [],
  mode: 'edit', // 'draw' | 'points' | 'connect' | 'measure' | 'trim' | 'edit'
  decompMode: 'auto', // 'auto' | 'triangles' | 'trapezoids'
  loopDecompModes: {}, // loopId -> 'auto' | 'triangles' | 'trapezoids'
  loopHoleOverrides: {}, // loopId -> true (вырез) | false (прибавить)
  unit: 'm', // 'm' | 'cm' | 'mm'
  gridStep: 0.1,
  angleStep: 1,
  snapGrid: true,
  snapOrtho: true,
  snapTrack: true,
  showAngles: true,
  showLabels: true,
  panMode: false,
  theme: 'dark',
  wastePct: 0,
  closureMeta: null,
  lockedEdges: new Set(),
  lockedAngles: new Set(),
  lockedVertices: new Set(),
  fictEnabled: true,
  fictEdges: {}, // edgePairKey -> { len: number, enabled: boolean }
  manualBases: {}, // segKey -> number (метры)
  customMeasures: [], // [{ id, label, len, perp, ref1, ref2, p1, p2 }]
  activeVertexIdx: -1,
  connectStartIdx: -1,
  measureStart: null,
  measureHover: null,
  trackedVertices: [],
  draftLenStr: '',
  mouseWorld: { x: 0, y: 0 },
  mouseInside: false,
  hoverSectionIdx: -1,
  lockedSectionIdx: -1,
  hoverEdgeIdx: -1,
  hoverVertexIdx: -1,
  mergeTargetIdx: -1,
  hoverTrimInfo: null,
  selectedVertices: new Set(),
  selectedEdges: new Set(),
  selectedFictEdgeKey: '',
  selBox: null, // { startScreen, currScreen }
  transformOp: null, // { kind: 'stretch'|'move', basePoints, origVerts, dx, dy, dragStartWorld }
  wallEditIdx: -1,
  wallEditDir: 'v',
  wallEditPreview: null,
  baseEditInfo: null,
  expandedSteps: new Set(),
  view: { cx: 2.5, cy: 2.2, zoom: 95 },
  computed: { loops: [], sections: [], requiredSegs: [], virtPoints: [], totalArea: 0, grossArea: 0, holesArea: 0, perim: 0, selfHits: [] },
};

export const history = { stack: [], idx: -1, max: 60 };
