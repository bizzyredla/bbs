// Swing phases and body measurements from pose landmarks. Pure functions, no DOM.
// A pose is {t, p:[33 {x,y}] in frame widths (y down), w:[33 {x,y,z}] metres}.
const NOSE = 0, LS = 11, RS = 12, LE = 13, RE = 14, LW = 15, RW = 16, LH = 23, RH = 24, LA = 27, RA = 28;
const mid = (a, b) => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, z: ((a.z || 0) + (b.z || 0)) / 2 });
const DEG = 180 / Math.PI;
const median = a => { const s = [...a].sort((p, q) => p - q); return s[s.length >> 1]; };

function series(poses) {
  const torso = median(poses.map(({ p }) => { const s = mid(p[LS], p[RS]), h = mid(p[LH], p[RH]); return Math.hypot(s.x - h.x, s.y - h.y); }));
  const raw = poses.map(({ t, p }) => {
    const h = mid(p[LW], p[RW]), s = mid(p[LS], p[RS]), hip = mid(p[LH], p[RH]);
    return { t, x: (h.x - hip.x) / torso, y: (h.y - hip.y) / torso, sh: (s.y - hip.y) / torso };
  });
  // 3-tap smoothing knocks out single-frame jitter without moving the peaks
  return raw.map((r, i) => {
    const a = raw[i - 1] || r, b = raw[i + 1] || r;
    return { t: r.t, x: (a.x + 2 * r.x + b.x) / 4, y: (a.y + 2 * r.y + b.y) / 4, sh: (a.sh + 2 * r.sh + b.sh) / 4 };
  });
}

// Returns {address, takeaway, top, impact, finish} as times, or null.
// Works on slowed-down files too: only relative timing is used.
export function detectEvents(poses) {
  if (poses.length < 12) return null;
  const s = series(poses), n = s.length;
  const speed = s.map((_, i) => { const a = s[Math.max(0, i - 1)], b = s[Math.min(n - 1, i + 1)]; return Math.hypot(b.x - a.x, b.y - a.y) / ((b.t - a.t) || 1); });
  // Hands above the lower chest = "high". A swing is high, low (impact), high.
  const high = s.map(q => q.y < q.sh * 0.55), runs = [];
  for (let i = 0; i < n; i++) if (high[i]) { const a = i; while (i + 1 < n && high[i + 1]) i++; runs.push([a, i]); }
  let pick = null;
  for (let r = 0; r + 1 < runs.length; r++) {
    const a = runs[r][1], b = runs[r + 1][0];
    // side change: hands finish on the other side of the body
    const sa = s[runs[r][0] + ((runs[r][1] - runs[r][0]) >> 1)].x, sb = s[b + ((runs[r + 1][1] - b) >> 1)].x;
    const v = Math.max(...speed.slice(a, b + 1)) * (Math.sign(sa) !== Math.sign(sb) ? 1.5 : 1);
    if (!pick || v > pick.v) pick = { v, A: runs[r], B: runs[r + 1] };
  }
  if (!pick) return null;
  const { A, B } = pick, arg = (from, to, f) => { let k = from; for (let i = from; i <= to; i++) if (f(i) > f(k)) k = i; return k; };
  const impact = arg(A[1], B[0], i => s[i].y);
  const vmax = Math.max(...speed.slice(A[1], B[0] + 1));
  // The top is where the hands turn around: the last near-still moment while high.
  // Speed is taken over a time window so landmark jitter doesn't swamp it.
  const win = (s[B[0]].t - s[A[1]].t) * 0.1;
  const calm = i => { let a = i, b = i; while (a > 0 && s[i].t - s[a].t < win) a--; while (b < n - 1 && s[b].t - s[i].t < win) b++; return Math.hypot(s[b].x - s[a].x, s[b].y - s[a].y) / (s[b].t - s[a].t); };
  let topIdx = arg(A[0], A[1], i => -calm(i));
  const still = calm(topIdx) + 0.04 * vmax;
  for (let i = topIdx; i <= A[1] && calm(i) <= still; i++) topIdx = i;
  // Takeaway: walk back until hands are low and nearly still.
  let k = A[0];
  while (k > 0 && !(speed[k] < 0.05 * vmax && !high[k])) k--;
  const settle = arg(B[0], B[1], i => -s[i].y);
  const takeaway = k, addr = Math.max(0, k - 2);
  if (!(takeaway < topIdx && topIdx < impact && impact < settle)) return null;
  return { address: s[addr].t, takeaway: s[takeaway].t, top: s[topIdx].t, impact: s[impact].t, finish: s[settle].t };
}

// A phone slo-mo clip may reach the browser at normal speed or already slowed
// down. A real downswing takes about a quarter second, which tells the two apart.
// The slo-mo rate itself is a setting: 120 and 240 are too close to guess, and a
// wrong guess would silently double or halve ball speed.
export function guessSlowdown(downswingFileSec, fileFps, slomoFps) {
  const f = Math.max(1, Math.round(slomoFps / fileFps));
  return Math.abs(Math.log(downswingFileSec / 0.26)) <= Math.abs(Math.log(downswingFileSec / f / 0.26)) ? 1 : f;
}

export const poseAt = (poses, t) => poses.reduce((b, q) => Math.abs(q.t - t) < Math.abs(b.t - t) ? q : b);

const turn = (w, a, b) => Math.atan2(w[b].z - w[a].z, w[b].x - w[a].x) * DEG;
const angDiff = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
const angleAt = (a, b, c) => {
  const u = [a.x - b.x, a.y - b.y, a.z - b.z], v = [c.x - b.x, c.y - b.y, c.z - b.z];
  const d = u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  return Math.acos(Math.max(-1, Math.min(1, d / (Math.hypot(...u) * Math.hypot(...v))))) * DEG;
};
const spine = p => { const s = mid(p[LS], p[RS]), h = mid(p[LH], p[RH]); return { side: Math.atan2(s.x - h.x, h.y - s.y) * DEG }; };

export function measure(poses, ev, { view, dir, slow }) {
  const A = poseAt(poses, ev.address), T = poseAt(poses, ev.top), I = poseAt(poses, ev.impact);
  // inches per frame width, from the model's own body-size estimate
  const len = q => { const s = mid(q[LS], q[RS]), a = mid(q[LA], q[RA]); return Math.hypot(s.x - a.x, s.y - a.y); };
  const inch = len(A.w) / len(A.p) * 39.37;
  const back = (ev.top - ev.takeaway) / slow, down = (ev.impact - ev.top) / slow;
  const hip = q => mid(q.p[LH], q.p[RH]), out = { backswing: back, downswing: down, tempo: back / down };
  if (view === 'face') {
    const lead = dir > 0 ? [LS, LE, LW] : [RS, RE, RW];
    out.shoulderTurn = angDiff(turn(T.w, RS, LS), turn(A.w, RS, LS));
    out.hipTurn = angDiff(turn(T.w, RH, LH), turn(A.w, RH, LH));
    out.headSway = (T.p[NOSE].x - A.p[NOSE].x) * dir * inch;
    out.hipShift = (hip(I).x - hip(A).x) * dir * inch;
    out.leadArm = angleAt(...lead.map(i => T.w[i]));
    out.sideTilt = -spine(I.p).side * dir;
  } else {
    const ball = Math.sign(mid(A.p[LW], A.p[RW]).x - hip(A).x) || 1;
    out.spineAddress = spine(A.p).side * ball;
    out.postureChange = spine(I.p).side * ball - out.spineAddress;
    out.headRise = (A.p[NOSE].y - I.p[NOSE].y) * inch;
    out.hipThrust = (hip(I).x - hip(A).x) * ball * inch;
  }
  return out;
}

// [key, label, unit, digits, low, high, advice when low, advice when high]
// Ranges are common coaching rules of thumb, not measurements of the user.
export const METRICS = {
  face: [
    ['tempo', 'Tempo', ':1', 1, 2.5, 3.6, 'Backswing is rushed. Count “one-two-three” to the top, “one” to the ball.', 'Long backswing for the downswing. Try a shorter, more continuous turn.'],
    ['shoulderTurn', 'Shoulder turn', '°', 0, 75, 110, 'Shoulders stop short. Turn until your back faces the target.', 'Big turn. Check that you can stay balanced and keep your lead arm long.'],
    ['hipTurn', 'Hip turn', '°', 0, 30, 60, 'Hips are quiet. Let the trail hip rotate behind you.', 'Hips turn a lot. Keep some flex in the trail knee to hold resistance.'],
    ['headSway', 'Head move to top', ' in', 1, -3, 1, 'Head drifts away from the target. Turn around your spine instead of sliding.', 'Head moves toward the target going back. Stay centred over the ball.'],
    ['hipShift', 'Hip shift at impact', ' in', 1, 1, 6, 'Weight stays back. Feel pressure move into the lead foot before you swing down.', 'Hips slide past the ball. Rotate the lead hip back as you strike.'],
    ['leadArm', 'Lead arm at top', '°', 0, 150, 181, 'Lead arm folds at the top. Stop the backswing when it starts to bend.', ''],
    ['sideTilt', 'Tilt behind ball', '°', 0, 0, 25, 'Upper body is ahead of the hips at impact. Keep your chest behind the ball.', 'Leaning well back at impact. Get your chest more over the lead leg.'],
  ],
  dtl: [
    ['tempo', 'Tempo', ':1', 1, 2.5, 3.6, 'Backswing is rushed. Count “one-two-three” to the top, “one” to the ball.', 'Long backswing for the downswing. Try a shorter, more continuous turn.'],
    ['spineAddress', 'Forward bend', '°', 0, 25, 50, 'Standing tall at address. Hinge more from the hips.', 'Very bent over at address. Stand a little taller.'],
    ['postureChange', 'Posture change', '°', 0, -10, 8, 'You stand up through impact. Keep your chest down until the ball is gone.', 'You dip into the ball. Keep your head level.'],
    ['headRise', 'Head rise', ' in', 1, -2.5, 2, 'Head drops into impact. Keep your height as you turn.', 'Head lifts before impact. Stay in your posture.'],
    ['hipThrust', 'Hips toward ball', ' in', 1, -6, 2, '', 'Hips move toward the ball (early extension). Keep them back as you rotate.'],
  ],
};

export function advice(view, m) {
  let worst = null;
  for (const [key, label, , , lo, hi, low, high] of METRICS[view]) {
    const v = m[key]; if (!Number.isFinite(v)) continue;
    const off = v < lo ? (lo - v) / (hi - lo) : v > hi ? (v - hi) / (hi - lo) : 0, text = v < lo ? low : high;
    if (off > 0.05 && text && (!worst || off > worst.off)) worst = { off, label, text };
  }
  return worst;
}
