import test from 'node:test';
import assert from 'node:assert/strict';
import { flight, shot } from '../js/physics.js';
import { detectEvents, guessSlowdown, measure } from '../js/swing.js';
import { findImpact, movingBlobs, trackBall, findRestingBall, fitLine } from '../js/track.js';

const near = (a, b, tol, m = '') => assert.ok(Math.abs(a - b) <= tol, `${m} got ${a}, want ${b} ±${tol}`);

test('carry matches published tour averages', () => {
  for (const [mph, la, rpm, yd] of [[167, 10.9, 2686, 275], [132, 12.1, 5361, 194], [120, 16.3, 7097, 172], [102, 24.2, 9304, 136]]) near(flight(mph, la, rpm).carryYd, yd, yd * 0.02);
  // LPGA rows were not used in the fit
  for (const [mph, la, rpm, yd] of [[140, 13.2, 2611, 218], [104, 19, 6699, 141], [86, 25.6, 8403, 107]]) near(flight(mph, la, rpm).carryYd, yd, yd * 0.06);
  assert.ok(shot('7 iron', 110, 18, 5000).carryYd > shot('7 iron', 110, 18, 0).carryYd);
});

// Hands swing on an arc round the chest; body stays put.
export function fakeSwing({ slow = 1, dir = 1, fps = 60 } = {}) {
  const key = [[0, 0], [1, 0], [1.75, 200], [2.0, 0], [2.35, -210], [3, -210]], poses = [];
  for (let t = 0; t <= 3; t += 1 / fps) {
    let j = 0; while (key[j + 1][0] < t && j < key.length - 2) j++;
    const [t0, a0] = key[j], [t1, a1] = key[j + 1], u = Math.min(1, (t - t0) / (t1 - t0));
    const e = t0 === 1.75 ? u * u : t0 === 2.0 ? 1 - (1 - u) ** 2 : (1 - Math.cos(Math.PI * u)) / 2;
    const a = (a0 + (a1 - a0) * e) * Math.PI / 180;
    const pt = (x, y, z = 0) => ({ x: 0.4 + x * 0.25, y: 0.3 + y * 0.25, z });
    const p = Array.from({ length: 33 }, () => pt(0, 0)), hand = [-Math.sin(a) * dir * 0.6, Math.cos(a) * 0.6];
    p[0] = pt(0, -0.25); p[11] = pt(0.2, 0); p[12] = pt(-0.2, 0); p[23] = pt(0.15, 0.5); p[24] = pt(-0.15, 0.5); p[27] = pt(0.2, 1.3); p[28] = pt(-0.2, 1.3);
    p[15] = p[16] = pt(...hand); p[13] = p[14] = pt(hand[0] / 2, hand[1] / 2);
    const w = p.map(q => ({ x: (q.x - 0.4) * 4, y: (q.y - 0.425) * 4, z: 0 })), yaw = Math.min(1, Math.max(0, a / 3.5)) * Math.PI / 2 * dir;
    w[11] = { x: 0.2 * Math.cos(yaw), y: -0.5, z: 0.2 * Math.sin(yaw) }; w[12] = { x: -w[11].x, y: -0.5, z: -w[11].z };
    poses.push({ t: t * slow, p, w });
  }
  return poses;
}

for (const o of [{}, { dir: -1 }, { slow: 8 }, { slow: 4, fps: 30 }]) test('finds swing phases ' + JSON.stringify(o), () => {
  const s = o.slow || 1, ev = detectEvents(fakeSwing(o));
  assert.ok(ev);
  near(ev.takeaway / s, 1.05, 0.12, 'takeaway'); near(ev.top / s, 1.75, 0.07, 'top'); near(ev.impact / s, 2, 0.04, 'impact');
  assert.equal(guessSlowdown(ev.impact - ev.top, 30, s === 4 ? 120 : 240), s);
  assert.equal(guessSlowdown((ev.impact - ev.top) / s, 240, 240), 1);
  const m = measure(fakeSwing(o), ev, { view: 'face', dir: o.dir || 1, slow: s });
  near(m.tempo, 2.9, 0.4, 'tempo'); near(m.shoulderTurn, 90, 12, 'turn'); near(m.headSway, 0, 0.5, 'sway');
});
test('no swing gives null', () => assert.equal(detectEvents(fakeSwing().slice(0, 50)), null));

test('impact is the last frame with the ball there', () => {
  assert.equal(findImpact([200, 201, 199, 200, 150, 202, 90, 88, 91, 89, 90]), 5); // dip = club passing
  assert.equal(findImpact([90, 91, 90, 92, 90, 91, 90, 90]), -1);
});

// Noisy scene: ball flies, slower club head follows the same line then curves up.
function scene({ mph, launch, dir, fps = 240, W = 1280, H = 720, pxPerM = 300, seed = 7 }) {
  let s = seed; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const diam = 0.04267 * pxPerM, ball = { x: dir > 0 ? 450 : 830, y: 560 }, v = mph / 2.236936 * pxPerM, a = launch * Math.PI / 180, frames = [], lag = 0.4 / fps;
  const dot = (g, x, y, r, len, val) => { for (let yy = Math.floor(y - r - len); yy <= y + r + len; yy++) for (let xx = Math.floor(x - r - len); xx <= x + r + len; xx++) {
    const ux = Math.cos(a) * dir, uy = -Math.sin(a), dx = xx - x, dy = yy - y, al = Math.max(-len / 2, Math.min(len / 2, dx * ux + dy * uy));
    if (xx >= 0 && yy >= 0 && xx < W && yy < H && Math.hypot(dx - al * ux, dy - al * uy) < r) g[yy * W + xx] = val; } };
  for (let f = -4; f < 16; f++) {
    const g = new Uint8Array(W * H); for (let i = 0; i < g.length; i++) g[i] = 80 + ((i * 7919) % 23) + rnd() * 8;
    const t = f / fps + lag, c = 0.68 * v * t, up = Math.max(0, t) * 60;
    dot(g, ball.x + dir * (c * Math.cos(up / 8) - 12), ball.y - Math.max(0, c) * 0.1 - up * up * 8, diam * 1.1, 6, 170);
    if (t <= 0) dot(g, ball.x, ball.y, diam / 2, 0, 235);
    else dot(g, ball.x + dir * v * Math.cos(a) * t, ball.y - v * Math.sin(a) * t, diam / 2, v / 2000, 215);
    frames.push({ t: f / fps, g });
  }
  return { frames, ball, diam, W, H, pxPerM, dt: 1 / fps };
}
for (const c of [{ mph: 150, launch: 12, dir: 1 }, { mph: 110, launch: 18, dir: -1 }, { mph: 70, launch: 30, dir: 1 }, { mph: 165, launch: 9, dir: -1 }]) test('tracks the ball, not the club ' + JSON.stringify(c), () => {
  const { frames, ball, diam, W, H, pxPerM, dt } = scene(c), out = [];
  for (let i = 1; i < frames.length - 1; i++) out.push({ t: frames[i].t, blobs: movingBlobs(frames[i - 1].g, frames[i].g, frames[i + 1].g, W, H, { x0: 0, y0: 0, x1: W, y1: H }, diam) });
  const f = trackBall(out.filter(q => q.t > -dt), ball, { impactT: -dt / 2, dt, dir: c.dir, diam, width: W, height: H, minSpeed: 6 * pxPerM, maxSpeed: 95 * pxPerM });
  assert.ok(f, 'no track');
  near(Math.hypot(f.vx, f.vy) / pxPerM * 2.236936, c.mph, c.mph * 0.02, 'mph'); near(Math.atan2(-f.vy, f.vx * c.dir) * 180 / Math.PI, c.launch, 1, 'launch');
  const r = findRestingBall(frames[0].g, frames.at(-1).g, W, H, { x: ball.x + 25, y: ball.y - 10 }, diam, 80);
  assert.ok(r && Math.hypot(r.x - ball.x, r.y - ball.y) < 3, 'resting ball ' + JSON.stringify(r));
});
test('line fit', () => near(fitLine([{ t: 0, x: 0, y: 0 }, { t: 1, x: 2, y: -1 }]).vx, 2, 1e-9));
