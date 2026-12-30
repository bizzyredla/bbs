// Clip in, swing + ball data out. Positions are in frame widths, times in file seconds.
import { loadPose, detect } from './pose.js';
import { detectEvents, guessSlowdown, measure } from './swing.js';
import { toGray, findRestingBall, patchMean, findImpact, movingBlobs, trackBall, fitLine } from './track.js';
import { shot, MPS_TO_MPH } from './physics.js';

const BALL_M = 0.04267;
export const canvas2d = (w, h) => {
  const c = document.createElement('canvas'); c.width = Math.round(w); c.height = Math.round(h);
  return c.getContext('2d', { willReadFrequently: true });
};
const sampleTimes = (times, from, to, max) => {
  const t = times.filter(x => x >= from && x <= to), step = Math.max(1, t.length / max);
  return Array.from({ length: Math.min(max, t.length) }, (_, i) => t[Math.floor(i * step)]);
};
const breathe = () => new Promise(r => setTimeout(r));

export const mPerWidth = cal => cal.refM / Math.hypot(cal.b.x - cal.a.x, cal.b.y - cal.a.y);
export const groundTilt = (cal, dir) => {
  const [l, r] = cal.a.x < cal.b.x ? [cal.a, cal.b] : [cal.b, cal.a];
  return Math.atan2(-(r.y - l.y) * dir, r.x - l.x) * 180 / Math.PI;
};

export async function analyze(clip, { view, dir, cal, slomoFps = 240 }, progress = () => {}) {
  const k = clip.height / clip.width, res = { view, dir, cal, poses: [], events: null, slow: 1, ball: null, track: null, notes: [] };
  progress(0.02, 'Loading the body model');
  const lm = await loadPose();
  const big = Math.max(clip.width, clip.height), pc = canvas2d(clip.width * 768 / big, clip.height * 768 / big);
  const run = async (ts, p0, p1, msg) => {
    const out = []; let i = 0;
    await clip.each(ts, pc, async t => { const q = detect(lm, pc.canvas, t); if (q) out.push(q); progress(p0 + (p1 - p0) * ++i / ts.length, msg); await breathe(); });
    return out;
  };
  const end = clip.times.at(-1);
  res.poses = await run(sampleTimes(clip.times, 0, end, 170), 0.05, 0.5, 'Finding the swing');
  let ev = detectEvents(res.poses);
  if (ev) {
    const pad = (ev.impact - ev.top) * 0.3;
    const have = new Set(res.poses.map(q => q.t));
    const more = await run(sampleTimes(clip.times, ev.top - pad, ev.finish, 90).filter(t => !have.has(t)), 0.5, 0.78, 'Reading body positions');
    res.poses = [...res.poses, ...more].sort((a, b) => a.t - b.t);
    ev = detectEvents(res.poses) || ev;
    res.slow = guessSlowdown(ev.impact - ev.top, clip.fps, slomoFps);
  } else res.notes.push('I couldn’t find a full swing. Scrub to each position and set it by hand.');
  res.events = ev;
  if (view === 'face' && cal && ev) await findBall(clip, res, k, progress);
  progress(1, 'Done');
  return res;
}

async function findBall(clip, res, k, progress) {
  progress(0.8, 'Tracking the ball');
  const { events: ev, cal, dir, slow } = res;
  const W = Math.min(1280, clip.width), H = Math.round(W * k), ctx = canvas2d(W, H), gray = () => toGray(ctx.getImageData(0, 0, W, H).data);
  const pxPerM = W / mPerWidth(cal), diam = BALL_M * pxPerM, guess = { x: cal.ball.x * W, y: cal.ball.y * W };
  await clip.draw(ev.address, ctx); const before = gray();
  await clip.draw(clip.times.at(-1), ctx); const after = gray();
  const rest = findRestingBall(before, after, W, H, guess, diam, Math.max(4 * diam, 0.06 * W)) || guess;
  res.ball = { x: rest.x / W, y: rest.y / W, found: rest !== guess };

  const ds = ev.impact - ev.top, ts = clip.times.filter(t => t > ev.impact - 0.6 * ds && t < ev.impact + 0.7 * ds);
  // Strip from just behind the ball to the target edge.
  const back = 3 * diam, roi = {
    x0: dir > 0 ? rest.x - back : 0, x1: dir > 0 ? W : rest.x + back, y0: 0, y1: Math.min(H, rest.y + 4 * diam) };
  const bright = [], blobs = []; let a = null, b = null, i = 0;
  await clip.each(ts, ctx, async t => {
    const c = { t, g: gray() };
    bright.push({ t, v: patchMean(c.g, W, H, rest, Math.max(1, diam * 0.3)) });
    if (a) blobs.push({ t: b.t, blobs: movingBlobs(a.g, b.g, c.g, W, H, roi, diam) });
    a = b; b = c;
    progress(0.8 + 0.19 * ++i / ts.length, 'Tracking the ball'); await breathe();
  });
  const hit = findImpact(bright.map(q => q.v));
  if (hit < 0) { res.notes.push('I couldn’t see the ball leave its spot. Mark it by hand, or redo the camera setup.'); return; }
  const tHit = bright[hit].t + clip.dt / 2;
  if (Math.abs(tHit - ev.impact) < 0.6 * ds) ev.impact = bright[hit].t;
  const pxps = mps => mps * pxPerM / slow; // real m/s to pixels per file second
  const fit = trackBall(blobs.filter(f => f.t > tHit - clip.dt), rest, {
    impactT: tHit, dt: clip.dt, dir, diam, width: W, height: H,
    minSpeed: pxps(6), maxSpeed: pxps(95), tilt: groundTilt(cal, dir) });
  if (fit) res.track = { auto: true, points: fit.points.map(p => ({ t: p.t, x: p.x / W, y: p.y / W })) };
  else res.notes.push(clip.fps * slow < 100
    ? 'Ball speed needs a 240 fps slo-mo clip. This one is too slow to follow the ball.'
    : 'I couldn’t follow the ball. Mark it by hand in two or more frames after impact.');
}

// Everything shown on the result screen. Cheap, so it reruns after any manual fix.
export function summarize(res, { club, altitudeFt }) {
  const out = { swing: null, shot: null }, { events: ev, slow, dir, cal } = res;
  if (ev && res.poses.length && ev.takeaway < ev.top && ev.top < ev.impact) out.swing = measure(res.poses, ev, res);
  if (cal && res.track?.points.length > 1) {
    const f = fitLine(res.track.points), m = mPerWidth(cal);
    if (f && f.vx * dir > 0) {
      const mid = res.track.points.reduce((s, p) => s + p.t, 0) / f.n, dtReal = Math.max(0, (mid - ev?.impact || 0) / slow);
      const vx = f.vx * dir * m * slow, up = -f.vy * m * slow, tilt = groundTilt(cal, dir) * Math.PI / 180;
      const v = Math.hypot(vx, up + 9.81 * dtReal), la = (Math.atan2(up + 9.81 * dtReal, vx) - tilt) * 180 / Math.PI;
      const span = Math.hypot(res.track.points.at(-1).x - res.track.points[0].x, res.track.points.at(-1).y - res.track.points[0].y);
      // 4% for setup and aim, plus how well the points agree
      const err = 0.04 + Math.max(f.rms, 0.0008) * 1.5 / span;
      if (v > 3 && v < 100 && la > -15 && la < 70) out.shot = { ...shot(club, v * MPS_TO_MPH, la, altitudeFt, err), points: f.n };
    }
  }
  return out;
}
