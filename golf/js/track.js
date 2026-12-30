// Finds the ball in grayscale frames. Pure functions, no DOM.
// Pixel units throughout. dir = +1 if the target is to the right of frame.

export function toGray(rgba, out) {
  const n = rgba.length >> 2, g = out || new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) g[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;
  return g;
}

// Connected blobs of value > thr inside roi {x0,y0,x1,y1}.
export function blobs(val, w, roi, thr) {
  const { x0, y0, x1, y1 } = roi, rw = x1 - x0, rh = y1 - y0, seen = new Uint8Array(rw * rh), out = [], st = [];
  const at = (x, y) => val[(y + y0) * w + x + x0];
  for (let sy = 0; sy < rh; sy++) for (let sx = 0; sx < rw; sx++) {
    if (seen[sy * rw + sx] || at(sx, sy) <= thr) continue;
    let a = 0, mx = 0, my = 0, sum = 0, xx = 0, yy = 0, xy = 0;
    seen[sy * rw + sx] = 1; st.push(sx, sy);
    while (st.length) {
      const y = st.pop(), x = st.pop(), v = at(x, y);
      a++; sum += v; mx += x; my += y; xx += x * x; yy += y * y; xy += x * y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= rw || ny >= rh || seen[ny * rw + nx] || at(nx, ny) <= thr) continue;
        seen[ny * rw + nx] = 1; st.push(nx, ny);
      }
    }
    const cx = mx / a, cy = my / a, sxx = xx / a - cx * cx + 1 / 12, syy = yy / a - cy * cy + 1 / 12, sxy = xy / a - cx * cy;
    const d = Math.sqrt(((sxx - syy) / 2) ** 2 + sxy * sxy), m = (sxx + syy) / 2;
    // 4*sigma is the full axis length of a uniform ellipse
    out.push({ x: cx + x0, y: cy + y0, area: a, major: 4 * Math.sqrt(m + d), minor: 4 * Math.sqrt(Math.max(m - d, 1e-6)), mean: sum / a });
  }
  return out;
}

const clampRoi = (r, w, h) => ({
  x0: Math.max(0, Math.floor(r.x0)), y0: Math.max(0, Math.floor(r.y0)),
  x1: Math.min(w, Math.ceil(r.x1)), y1: Math.min(h, Math.ceil(r.y1)),
});

// Resting ball: bright round thing near `guess` before the swing, gone after it.
export function findRestingBall(before, after, w, h, guess, diam, reach) {
  const roi = clampRoi({ x0: guess.x - reach, x1: guess.x + reach, y0: guess.y - reach, y1: guess.y + reach }, w, h);
  const diff = new Uint8Array(w * h);
  for (let y = roi.y0; y < roi.y1; y++) for (let x = roi.x0; x < roi.x1; x++) {
    const i = y * w + x; diff[i] = Math.max(0, before[i] - after[i]);
  }
  let best = null;
  for (const b of blobs(diff, w, roi, 28)) {
    const size = Math.sqrt(b.major * b.minor) / diam, round = b.minor / b.major;
    if (size < 0.5 || size > 1.9 || round < 0.55) continue;
    const near = 1 - 0.5 * Math.hypot(b.x - guess.x, b.y - guess.y) / (reach * 1.42);
    const score = round * Math.min(size, 1 / size) * b.mean * near;
    if (!best || score > best.score) best = { x: b.x, y: b.y, score };
  }
  return best;
}

export function patchMean(g, w, h, c, r) {
  let s = 0, n = 0;
  for (let y = Math.round(c.y - r); y <= c.y + r; y++) for (let x = Math.round(c.x - r); x <= c.x + r; x++)
    if (x >= 0 && y >= 0 && x < w && y < h) { s += g[y * w + x]; n++; }
  return n ? s / n : 0;
}

// Index of the last frame with the ball still in place, or -1. Uses the split
// that best separates the series into two flat levels.
export function findImpact(series) {
  const n = series.length;
  const med = a => { const s = [...a].sort((p, q) => p - q); return s[s.length >> 1]; };
  let best = -1, cost = Infinity, step = 0;
  for (let k = 2; k < n - 3; k++) {
    const a = med(series.slice(0, k + 1)), b = med(series.slice(k + 1));
    let c = 0;
    for (let i = 0; i < n; i++) c += Math.min(40, Math.abs(series[i] - (i <= k ? a : b)));
    if (c < cost) { cost = c; best = k; step = Math.abs(a - b); }
  }
  return step > 15 ? best : -1;
}

// Things present only in `cur`: same-sign difference from both neighbours.
export function movingBlobs(prev, cur, next, w, h, roi, diam) {
  const r = clampRoi(roi, w, h), m = new Uint8Array(w * h);
  let noise = 0, n = 0;
  for (let y = r.y0; y < r.y1; y++) for (let x = r.x0; x < r.x1; x++) {
    const i = y * w + x, a = cur[i] - prev[i], b = cur[i] - next[i];
    const v = a > 0 && b > 0 ? Math.min(a, b) : a < 0 && b < 0 ? Math.min(-a, -b) : 0;
    m[i] = v; noise += v; n++;
  }
  const thr = Math.max(14, 5 * noise / Math.max(n, 1));
  return blobs(m, w, r, thr).filter(b =>
    b.minor > 0.35 * diam && b.minor < 2 * diam && b.major < 9 * diam && b.area > 0.2 * diam * diam);
}

function lsq(p) {
  const n = p.length, mt = p.reduce((s, q) => s + q.t, 0) / n, mx = p.reduce((s, q) => s + q.x, 0) / n, my = p.reduce((s, q) => s + q.y, 0) / n;
  let tt = 0, tx = 0, ty = 0;
  for (const q of p) { tt += (q.t - mt) ** 2; tx += (q.t - mt) * (q.x - mx); ty += (q.t - mt) * (q.y - my); }
  if (!tt) return null;
  const vx = tx / tt, vy = ty / tt;
  let e = 0; for (const q of p) e += (mx + vx * (q.t - mt) - q.x) ** 2 + (my + vy * (q.t - mt) - q.y) ** 2;
  return { vx, vy, x0: mx - vx * mt, y0: my - vy * mt, rms: Math.sqrt(e / n), n };
}
export const fitLine = lsq;

// frames: [{t, blobs}] after impact, t in seconds. Straight, constant-speed line
// that starts at the ball around impactT. Club head and debris also move, so the
// winner is the line seen in the largest share of the frames it should be in.
export function trackBall(frames, ball, { impactT, dt, dir, diam, width, height, minSpeed, maxSpeed, tilt = 0 }) {
  let best = null;
  const inView = (x, y) => x > 0 && y > 0 && x < width && y < height;
  for (let i = 0; i < frames.length - 1; i++) for (let j = i + 1; j < Math.min(frames.length, i + 6); j++)
    for (const a of frames[i].blobs) for (const b of frames[j].blobs) {
      const T = frames[j].t - frames[i].t, vx = (b.x - a.x) / T, vy = (b.y - a.y) / T, v = Math.hypot(vx, vy);
      if (v < minSpeed || v > maxSpeed || vx * dir <= 0) continue;
      const ang = Math.atan2(-vy, vx * dir) * 180 / Math.PI - tilt;
      if (ang < -12 || ang > 65) continue;
      const t0 = frames[i].t - ((a.x - ball.x) * vx + (a.y - ball.y) * vy) / (v * v);
      if (Math.abs(t0 - impactT) > 2.5 * dt) continue;
      if (Math.abs((a.x - ball.x) * vy - (a.y - ball.y) * vx) / v > 1.5 * diam) continue;
      const tol = Math.max(0.7 * diam, 0.06 * v * dt), hits = [];
      let expected = 0;
      for (const f of frames) {
        if (f.t < t0 + Math.max(0.5 * dt, 1.5 * diam / v)) continue;
        const px = ball.x + vx * (f.t - t0), py = ball.y + vy * (f.t - t0);
        if (!inView(px, py)) break;
        expected++;
        let h = null, hd = tol;
        for (const c of f.blobs) { const d = Math.hypot(c.x - px, c.y - py); if (d < hd) { hd = d; h = c; } }
        if (h) hits.push({ t: f.t, x: h.x, y: h.y });
      }
      if (hits.length < 3 || hits.length < 0.5 * expected) continue;
      const fit = lsq(hits), score = hits.length / expected * Math.min(1, hits.length / 5) * (1 - 0.4 * Math.min(1, fit.rms / tol));
      if (!best || score > best.score) best = { ...fit, score, points: hits };
    }
  return best;
}
