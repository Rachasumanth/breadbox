import type { Rect } from './layout2d';

export interface Pt {
  x: number;
  y: number;
}

function inflate(r: Rect, m: number): Rect {
  return { x: r.x - m, y: r.y - m, w: r.w + m * 2, h: r.h + m * 2 };
}

function inside(r: Rect, x: number, y: number): boolean {
  return x > r.x && x < r.x + r.w && y > r.y && y < r.y + r.h;
}

function simplify(points: Pt[]): Pt[] {
  if (points.length <= 2) return points;
  const out: Pt[] = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const a = out[out.length - 1];
    const b = points[i];
    const c = points[i + 1];
    const collinear = (Math.abs(a.x - b.x) < 0.01 && Math.abs(b.x - c.x) < 0.01) || (Math.abs(a.y - b.y) < 0.01 && Math.abs(b.y - c.y) < 0.01);
    if (!collinear) out.push(b);
  }
  out.push(points[points.length - 1]);
  return out;
}

/**
 * Obstacle-avoiding Manhattan (orthogonal) A* routing between two pin anchors.
 * Falls back to a clean L-route if the search space is blocked.
 */
export function routeOrthogonal(start: Pt, end: Pt, obstacles: Rect[], margin = 8, avoid: Pt[][] = []): Pt[] {
  if (Math.hypot(start.x - end.x, start.y - end.y) < 18) return [start, end];
  const pad = 110;
  const minX = Math.min(start.x, end.x) - pad;
  const maxX = Math.max(start.x, end.x) + pad;
  const minY = Math.min(start.y, end.y) - pad;
  const maxY = Math.max(start.y, end.y) + pad;
  const span = Math.max(maxX - minX, maxY - minY);
  const step = Math.max(10, Math.ceil(span / 90));
  const cols = Math.ceil((maxX - minX) / step) + 1;
  const rows = Math.ceil((maxY - minY) / step) + 1;
  if (cols * rows > 16000) {
    // Too large: simple 3-segment route.
    const midX = (start.x + end.x) / 2;
    return simplify([start, { x: midX, y: start.y }, { x: midX, y: end.y }, end]);
  }
  const blocked = new Uint8Array(cols * rows);
  const inflated = obstacles.map((o) => inflate(o, margin));
  const cellOf = (p: Pt): [number, number] => [
    Math.max(0, Math.min(cols - 1, Math.round((p.x - minX) / step))),
    Math.max(0, Math.min(rows - 1, Math.round((p.y - minY) / step))),
  ];
  const sx = Math.max(0, Math.min(cols - 1, Math.round((start.x - minX) / step)));
  const sy = Math.max(0, Math.min(rows - 1, Math.round((start.y - minY) / step)));
  const ex = Math.max(0, Math.min(cols - 1, Math.round((end.x - minX) / step)));
  const ey = Math.max(0, Math.min(rows - 1, Math.round((end.y - minY) / step)));
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const wx = minX + c * step;
      const wy = minY + r * step;
      if ((c === sx && r === sy) || (c === ex && r === ey)) continue;
      if (inflated.some((o) => inside(o, wx, wy))) blocked[r * cols + c] = 1;
    }
  }
  // Carve a small exit/entry corridor around each pin anchor. Component bodies stay
  // blocked, so wires leave the pin and then route around the component instead of
  // cutting straight through the board.
  for (let dr = -1; dr <= 1; dr++) {
    for (let dc = -1; dc <= 1; dc++) {
      const c1 = sx + dc;
      const r1 = sy + dr;
      if (c1 >= 0 && r1 >= 0 && c1 < cols && r1 < rows) blocked[r1 * cols + c1] = 0;
      const c2 = ex + dc;
      const r2 = ey + dr;
      if (c2 >= 0 && r2 >= 0 && c2 < cols && r2 < rows) blocked[r2 * cols + c2] = 0;
    }
  }
  // Soft congestion map: encourage new routes to avoid running over or alongside
  // wires already routed for earlier nets, which reduces crossings and bundles.
  const congestion = new Float32Array(cols * rows);
  if (avoid.length > 0) {
    const mark = (c: number, r: number, weight: number) => {
      if (c < 0 || r < 0 || c >= cols || r >= rows) return;
      const i = r * cols + c;
      if (congestion[i] < weight) congestion[i] = weight;
    };
    for (const poly of avoid) {
      for (let i = 0; i + 1 < poly.length; i++) {
        const a = poly[i];
        const b = poly[i + 1];
        if (Math.abs(a.y - b.y) <= 0.5) {
          const r = Math.round((a.y - minY) / step);
          const c0 = Math.round((Math.min(a.x, b.x) - minX) / step);
          const c1 = Math.round((Math.max(a.x, b.x) - minX) / step);
          for (let c = c0; c <= c1; c++) {
            mark(c, r, 2);
            mark(c, r - 1, 0.5);
            mark(c, r + 1, 0.5);
          }
        } else if (Math.abs(a.x - b.x) <= 0.5) {
          const c = Math.round((a.x - minX) / step);
          const r0 = Math.round((Math.min(a.y, b.y) - minY) / step);
          const r1 = Math.round((Math.max(a.y, b.y) - minY) / step);
          for (let r = r0; r <= r1; r++) {
            mark(c, r, 2);
            mark(c - 1, r, 0.5);
            mark(c + 1, r, 0.5);
          }
        }
      }
    }
  }
  const idx = (c: number, r: number) => r * cols + c;
  const startI = idx(sx, sy);
  const endI = idx(ex, ey);
  const gScore = new Float32Array(cols * rows).fill(Infinity);
  const fScore = new Float32Array(cols * rows).fill(Infinity);
  const came = new Int32Array(cols * rows).fill(-1);
  const closed = new Uint8Array(cols * rows);
  // Track direction to add bend penalty: 0 none, 1 horiz, 2 vert
  const dir = new Int8Array(cols * rows);
  const open: Array<{ i: number; f: number }> = [];
  const pushOpen = (i: number, f: number) => {
    open.push({ i, f });
    let n = open.length - 1;
    while (n > 0) {
      const p = (n - 1) >> 1;
      if (open[p].f <= open[n].f) break;
      [open[p], open[n]] = [open[n], open[p]];
      n = p;
    }
  };
  const popOpen = () => {
    const top = open[0];
    const last = open.pop()!;
    if (open.length) {
      open[0] = last;
      let n = 0;
      for (;;) {
        const l = n * 2 + 1;
        const r = l + 1;
        let m = n;
        if (l < open.length && open[l].f < open[m].f) m = l;
        if (r < open.length && open[r].f < open[m].f) m = r;
        if (m === n) break;
        [open[m], open[n]] = [open[n], open[m]];
        n = m;
      }
    }
    return top;
  };
  gScore[startI] = 0;
  fScore[startI] = Math.abs(sx - ex) + Math.abs(sy - ey);
  pushOpen(startI, fScore[startI]);
  let found = false;
  while (open.length) {
    const { i } = popOpen();
    if (closed[i]) continue;
    closed[i] = 1;
    if (i === endI) {
      found = true;
      break;
    }
    const c = i % cols;
    const r = (i - c) / cols;
    const neighbors: Array<[number, number, number]> = [
      [c + 1, r, 1],
      [c - 1, r, 1],
      [c, r + 1, 2],
      [c, r - 1, 2],
    ];
    for (const [nc, nr, nd] of neighbors) {
      if (nc < 0 || nr < 0 || nc >= cols || nr >= rows) continue;
      const ni = idx(nc, nr);
      if (closed[ni] || blocked[ni]) continue;
      const bend = dir[i] && dir[i] !== nd ? 4 : 0;
      const congestionPenalty = congestion[ni] * step * 4;
      const tentative = gScore[i] + step + bend + congestionPenalty;
      if (tentative < gScore[ni]) {
        gScore[ni] = tentative;
        came[ni] = i;
        dir[ni] = nd;
        fScore[ni] = tentative + (Math.abs(nc - ex) + Math.abs(nr - ey)) * step;
        pushOpen(ni, fScore[ni]);
      }
    }
  }
  if (!found) {
    const midX = (start.x + end.x) / 2;
    return simplify([start, { x: midX, y: start.y }, { x: midX, y: end.y }, end]);
  }
  const path: Pt[] = [];
  let cur = endI;
  while (cur !== -1) {
    const c = cur % cols;
    const r = (cur - c) / cols;
    path.push({ x: minX + c * step, y: minY + r * step });
    cur = came[cur];
  }
  path.reverse();
  path[0] = start;
  path[path.length - 1] = end;
  // Simplify to long straight runs.
  let pts = simplify(path);
  // Extend start/end along the first/last direction so wires exit pins cleanly.
  const ortho = pts.map((p) => ({ x: p.x, y: p.y }));
  return ortho;
}

/** Minimum spanning tree over pin points using Manhattan distance (for bus-style net routing). */
export function minimumSpanningEdges<T extends { pt: Pt }>(points: T[]): Array<[T, T]> {
  if (points.length < 2) return [];
  const n = points.length;
  const inTree = new Array<boolean>(n).fill(false);
  const dist = new Array<number>(n).fill(Infinity);
  const parent = new Array<number>(n).fill(-1);
  dist[0] = 0;
  const edges: Array<[T, T]> = [];
  for (let iter = 0; iter < n; iter++) {
    let u = -1;
    for (let i = 0; i < n; i++) {
      if (!inTree[i] && (u === -1 || dist[i] < dist[u])) u = i;
    }
    if (u === -1 || !Number.isFinite(dist[u])) break;
    inTree[u] = true;
    if (parent[u] !== -1) edges.push([points[parent[u]], points[u]]);
    for (let v = 0; v < n; v++) {
      if (inTree[v]) continue;
      const d = Math.abs(points[u].pt.x - points[v].pt.x) + Math.abs(points[u].pt.y - points[v].pt.y);
      if (d < dist[v]) {
        dist[v] = d;
        parent[v] = u;
      }
    }
  }
  return edges;
}

/** Rounded orthogonal SVG path. */
export function orthogonalPath(points: Pt[], radius = 8): string {
  if (points.length < 2) return '';
  if (points.length === 2) return `M ${points[0].x} ${points[0].y} L ${points[1].x} ${points[1].y}`;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i++) {
    const prev = points[i - 1];
    const cur = points[i];
    const next = points[i + 1];
    const d1 = Math.hypot(cur.x - prev.x, cur.y - prev.y);
    const d2 = Math.hypot(next.x - cur.x, next.y - cur.y);
    const r = Math.min(radius, d1 / 2, d2 / 2);
    if (r < 0.5) {
      d += ` L ${cur.x} ${cur.y}`;
      continue;
    }
    const p1 = { x: cur.x - ((cur.x - prev.x) / d1) * r, y: cur.y - ((cur.y - prev.y) / d1) * r };
    const p2 = { x: cur.x + ((next.x - cur.x) / d2) * r, y: cur.y + ((next.y - cur.y) / d2) * r };
    d += ` L ${p1.x} ${p1.y} Q ${cur.x} ${cur.y} ${p2.x} ${p2.y}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

/** Smooth cubic Bezier jumper wire between two points. */
export function curvedPath(start: Pt, end: Pt): string {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const dist = Math.hypot(dx, dy);
  const bow = Math.min(90, Math.max(24, dist * 0.32));
  // Bow perpendicular to the chord.
  const nx = dist > 0 ? -dy / dist : 0;
  const ny = dist > 0 ? dx / dist : 1;
  const c1 = { x: start.x + dx * 0.25 + nx * bow, y: start.y + dy * 0.25 + ny * bow };
  const c2 = { x: start.x + dx * 0.75 + nx * bow, y: start.y + dy * 0.75 + ny * bow };
  return `M ${start.x} ${start.y} C ${c1.x} ${c1.y}, ${c2.x} ${c2.y}, ${end.x} ${end.y}`;
}

export interface WireGeom {
  id: string;
  netId: string;
  points: Pt[];
}

export interface Crossing {
  wireId: string;
  segIndex: number;
  t: number; // 0..1 along the horizontal segment
  x: number;
  y: number;
}

/** Find crossings between horizontal segments of one wire and vertical segments of another net. */
export function findCrossings(wires: WireGeom[]): Map<string, Crossing[]> {
  const out = new Map<string, Crossing[]>();
  for (let a = 0; a < wires.length; a++) {
    for (let b = 0; b < wires.length; b++) {
      if (a === b) continue;
      const wa = wires[a];
      const wb = wires[b];
      if (wa.netId === wb.netId) continue;
      for (let si = 0; si < wa.points.length - 1; si++) {
        const p1 = wa.points[si];
        const p2 = wa.points[si + 1];
        if (Math.abs(p1.y - p2.y) > 0.5) continue; // only horizontal
        const y = p1.y;
        const x0 = Math.min(p1.x, p2.x);
        const x1 = Math.max(p1.x, p2.x);
        for (let sj = 0; sj < wb.points.length - 1; sj++) {
          const q1 = wb.points[sj];
          const q2 = wb.points[sj + 1];
          if (Math.abs(q1.x - q2.x) > 0.5) continue; // only vertical
          const x = q1.x;
          const y0 = Math.min(q1.y, q2.y);
          const y1 = Math.max(q1.y, q2.y);
          if (x > x0 + 6 && x < x1 - 6 && y > y0 + 6 && y < y1 - 6) {
            const list = out.get(wa.id) ?? [];
            list.push({ wireId: wa.id, segIndex: si, t: (x - p1.x) / (p2.x - p1.x), x, y });
            out.set(wa.id, list);
          }
        }
      }
    }
  }
  return out;
}

/** Build an orthogonal path with small semicircular jumper bridges at crossings. */
export function orthogonalPathWithBridges(points: Pt[], crossings: Crossing[] = [], radius = 8): string {
  if (crossings.length === 0) return orthogonalPath(points, radius);
  let d = '';
  for (let i = 0; i < points.length - 1; i++) {
    const a = points[i];
    const b = points[i + 1];
    const isHoriz = Math.abs(a.y - b.y) < 0.5;
    const segCross = isHoriz ? crossings.filter((c) => c.segIndex === i).sort((p, q) => (b.x >= a.x ? p.x - q.x : q.x - p.x)) : [];
    if (i === 0) d += `M ${a.x} ${a.y}`;
    if (segCross.length === 0) {
      d += ` L ${b.x} ${b.y}`;
      continue;
    }
    const dirSign = b.x >= a.x ? 1 : -1;
    for (const c of segCross) {
      const r = 4;
      const pre = { x: c.x - dirSign * r, y: c.y };
      const post = { x: c.x + dirSign * r, y: c.y };
      d += ` L ${pre.x} ${pre.y} A ${r} ${r} 0 0 ${dirSign > 0 ? 1 : 0} ${post.x} ${post.y}`;
    }
    d += ` L ${b.x} ${b.y}`;
  }
  return d;
}
