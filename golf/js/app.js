import { CLUBS } from './physics.js';
import { METRICS, advice, poseAt } from './swing.js';
import { openClip } from './video.js';
import { analyze, summarize, canvas2d, groundTilt } from './analyze.js';
import { settings, set, saveShot, deleteShot, allShots } from './store.js';

const main = document.getElementById('main'), nav = document.getElementById('nav');
const $ = s => main.querySelector(s);
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const dir = () => settings.hand === 'R' ? 1 : -1;
const r0 = v => Math.round(v);
let clip = null;

function screen(html, { tab } = {}) {
  main.innerHTML = html; scrollTo(0, 0); nav.hidden = !tab;
  for (const b of nav.children) b.classList.toggle('on', b.dataset.go === tab);
}
const on = (sel, ev, fn) => main.querySelectorAll(sel).forEach(e => e.addEventListener(ev, () => fn(e)));
nav.addEventListener('click', e => ({ shoot, history, setup })[e.target.dataset.go]?.());

// ---------- Shoot ----------
function clubRow() {
  return `<div class="clubs" role="group" aria-label="Club">${CLUBS.map(c => `<button data-club="${c.name}" class="${c.name === settings.club ? 'on' : ''}" aria-pressed="${c.name === settings.club}">${c.name}</button>`).join('')}</div>`;
}
function shoot(error) {
  const face = settings.view === 'face';
  screen(`<h1>Tripod Golf</h1>${error ? `<p class="note err" role="alert">${esc(error)}</p>` : ''}
  ${clubRow()}
  <div class="seg" role="group" aria-label="Camera view">
    <button data-view="face" class="${face ? 'on' : ''}" aria-pressed="${face}">Face-on<small>swing + distance</small></button>
    <button data-view="dtl" class="${face ? '' : 'on'}" aria-pressed="${!face}">Down the line<small>swing only</small></button></div>
  <button class="go" id="pick">Choose slo-mo video</button>
  <button class="go second" id="rec">Record here (swing only)</button>
  <input type="file" id="file" accept="video/*" hidden>
  ${face ? `<p class="soft">${settings.cal ? 'Camera setup saved. If the tripod moved, <button id="recal">Redo camera setup</button>' : 'Your first video includes a one-time step to mark the ball and scale.'}</p>` : ''}
  ${face ? facePlan() : dtlPlan()}`, { tab: 'shoot' });
  on('[data-club]', 'click', b => { set({ club: b.dataset.club }); on2(b); });
  on('[data-view]', 'click', b => { set({ view: b.dataset.view }); shoot(); });
  on('#pick', 'click', () => $('#file').click());
  on('#file', 'change', f => f.files[0] && load(f.files[0]));
  on('#rec', 'click', record);
  on('#recal', 'click', () => { set({ cal: null }); shoot(); });
  $('.clubs .on')?.scrollIntoView({ inline: 'center', block: 'nearest' });
}
const on2 = b => { for (const x of b.parentNode.children) { x.classList.toggle('on', x === b); x.setAttribute('aria-pressed', x === b); } };

function facePlan() {
  const f = dir() < 0 ? 'transform="translate(340 0) scale(-1 1)"' : '';
  return `<h2>Where to put the tripod</h2>
  <svg class="plan" viewBox="0 0 340 170" role="img" aria-label="Seen from above: you stand on one side of the ball, the phone on the other, with open space toward the target">
  <g ${f}><path d="M100 78H318" stroke="#12382b" stroke-width="2" stroke-dasharray="6 5"/><path d="M318 72l12 6-12 6z" fill="#12382b"/>
  <path d="M172 146L24 40M172 146L320 40" stroke="#12382b" opacity=".3"/><ellipse cx="100" cy="42" rx="24" ry="9" fill="#12382b"/><circle cx="100" cy="44" r="9" fill="#12382b" stroke="#dfe9dc" stroke-width="2"/>
  <path d="M90 92H180" stroke="#b3391a" stroke-width="4"/><circle cx="100" cy="78" r="5" fill="#fff" stroke="#11241c"/><rect x="156" y="144" width="32" height="10" rx="2" fill="#11241c"/></g><g font-size="12" fill="#11241c" text-anchor="middle"><text x="${dir() > 0 ? 100 : 240}" y="26">You</text><text x="${dir() > 0 ? 290 : 50}" y="98">Target</text><text x="${dir() > 0 ? 218 : 122}" y="153">Phone</text></g></svg>
  <ol><li>Phone sideways, waist high, 10 to 13 ft from the ball, facing you square to the target line.</li>
  <li>Put the ball toward one side of the picture, with at least 5 ft of open space on the target side.</li>
  <li>For the first video, lay a ${settings.refIn}″ stick flat on the ground, 2 to 3 inches to the phone side of the ball and parallel to the target line. A club works too.</li>
  <li>Open Camera, choose Slo-mo at 1080p, ${settings.slomoFps} fps, and film the swing. Bright daylight works best.</li>
  <li>Come back here and choose the video.</li></ol>`;
}
const dtlPlan = () => `<h2>Where to put the tripod</h2><ol><li>Phone upright, hand high, about 10 ft behind the ball, looking at the target along your hand line.</li><li>Keep your whole body and the club in the picture.</li><li>Film in slo-mo with the Camera app, or tap Record here.</li></ol><p class="soft">Distance can’t be measured from this angle.</p>`;

// ---------- Record in the app ----------
async function record() {
  let stream, wake, stop = false, rec;
  const box = document.createElement('div'); box.className = 'live';
  box.innerHTML = '<video playsinline muted autoplay></video><div class="count" aria-live="assertive"></div><div class="bar"><button id="x">Cancel</button><button id="s" class="on-dark">Start</button></div>';
  const audio = new (window.AudioContext || window.webkitAudioContext)();
  const beep = (f, d = 0.12) => { const o = audio.createOscillator(), g = audio.createGain(); o.frequency.value = f; g.gain.value = 0.4; o.connect(g).connect(audio.destination); o.start(); o.stop(audio.currentTime + d); };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const done = () => { stop = true; if (rec?.state === 'recording') rec.stop(); stream?.getTracks().forEach(t => t.stop()); wake?.release().catch(() => {}); audio.close().catch(() => {}); box.remove(); };
  try {
    if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error('This browser can’t record video. Use the Camera app instead.');
    stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: 'environment', width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 } } });
  } catch (e) { done(); return shoot(e.name === 'NotAllowedError' ? 'Camera access is off. Allow it for this site in Settings, then try again.' : e.message); }
  document.body.append(box);
  const v = box.querySelector('video'), count = box.querySelector('.count');
  v.srcObject = stream; v.play().catch(() => {});
  wake = await navigator.wakeLock?.request('screen').catch(() => null);
  box.querySelector('#x').onclick = () => { done(); shoot(); };
  box.querySelector('#s').onclick = async e => {
    e.target.disabled = true; audio.resume();
    for (let i = 8; i > 0 && !stop; i--) { count.textContent = i; if (i <= 3) beep(660); await wait(1000); }
    if (stop) return;
    const parts = [], type = ['video/mp4', 'video/webm'].find(t => MediaRecorder.isTypeSupported(t));
    rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 20e6 });
    rec.ondataavailable = d => d.data.size && parts.push(d.data);
    const ended = new Promise(r => rec.onstop = r);
    beep(1100, 0.4); count.textContent = 'Swing'; count.style.fontSize = '16vmin'; rec.start();
    await wait(8000); if (stop) return;
    rec.stop(); await ended; beep(440, 0.3); done();
    load(new Blob(parts, { type }), { recorded: true });
  };
}

// ---------- Load, calibrate, analyze ----------
async function load(blob, { recorded = false } = {}) {
  screen('<h1>Opening video</h1><progress></progress>');
  try {
    clip?.close(); clip = null; clip = await openClip(blob);
    // Marking the scale only pays off when the clip can show the ball.
    if (settings.view === 'face' && !recorded && !calFits()) return calibrate();
    await run();
  } catch (e) { console.error(e); shoot(e.message || 'That video could not be opened.'); }
}
const calFits = () => settings.cal && Math.abs(settings.cal.k - clip.height / clip.width) < 0.01;

async function run() {
  screen('<h1>Analyzing</h1><progress max="1" value="0"></progress><p id="msg" class="soft" aria-live="polite"></p><p class="soft">Keep this screen open. The video stays on your phone.</p>');
  const bar = $('progress'), msg = $('#msg');
  const res = await analyze(clip, { view: settings.view, dir: dir(), slomoFps: settings.slomoFps, cal: settings.view === 'face' && calFits() ? settings.cal : null }, (p, m) => { bar.value = p; msg.textContent = m; });
  await result(res);
}

const point = (e, cv) => { const r = cv.getBoundingClientRect(), s = Math.min(r.width / cv.width, r.height / cv.height); // object-fit: contain
  return { x: (e.clientX - r.left - (r.width - cv.width * s) / 2) / s / cv.width, y: (e.clientY - r.top - (r.height - cv.height * s) / 2) / s / cv.width }; };
const viewCanvas = () => { const s = Math.min(1, 1600 / Math.max(clip.width, clip.height)); return [r0(clip.width * s), r0(clip.height * s)]; };

async function calibrate() {
  const [w, h] = viewCanvas(), k = h / w;
  screen(`<h1>Mark the scale</h1><p>Drag <b>A</b> and <b>B</b> to the ends of the stick, and the <b>circle</b> onto the ball. This sets every distance, so take a second to be exact.</p>
  <div class="frame"><canvas width="${w}" height="${h}"></canvas></div><input type="range" min="0" max="${clip.times.length - 1}" value="0" aria-label="Video position">
  <label class="f">Stick length (inches)<input id="ref" type="number" inputmode="decimal" min="12" max="120" value="${settings.refIn}"></label>
  <p class="soft">A driver is about 45″, a 7 iron about 37″, an alignment stick 48″.</p>
  <button class="go" id="ok">Use this setup</button><button class="go second" id="skip">Skip, swing only</button>`);
  const cv = $('canvas'), ctx = cv.getContext('2d'), img = canvas2d(w, h), d = dir();
  const pts = { ball: { x: d > 0 ? 0.35 : 0.65, y: k * 0.8 }, a: { x: 0.25, y: k * 0.88 }, b: { x: 0.75, y: k * 0.88 } };
  let held = null;
  const paint = () => {
    ctx.drawImage(img.canvas, 0, 0); ctx.lineWidth = w / 400; ctx.strokeStyle = '#ffd21f'; ctx.fillStyle = '#ffd21f'; ctx.font = `700 ${w / 32}px system-ui`;
    ctx.beginPath(); ctx.moveTo(pts.a.x * w, pts.a.y * w); ctx.lineTo(pts.b.x * w, pts.b.y * w); ctx.stroke();
    for (const [n, p] of Object.entries(pts)) { ctx.beginPath(); ctx.arc(p.x * w, p.y * w, w / (n === 'ball' ? 60 : 110), 0, 7); ctx.stroke(); if (n !== 'ball') ctx.fillText(n.toUpperCase(), p.x * w - w / 90, p.y * w - w / 50); }
    if (held) { // loupe, opposite side from the finger
      const p = pts[held], R = Math.min(w, h) * 0.24, cx = p.x < 0.5 ? w - R - 8 : R + 8, cy = R + 8, z = 5;
      ctx.save(); ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.clip(); ctx.fillStyle = '#000'; ctx.fillRect(cx - R, cy - R, 2 * R, 2 * R);
      ctx.drawImage(img.canvas, p.x * w - R / z, p.y * w - R / z, 2 * R / z, 2 * R / z, cx - R, cy - R, 2 * R, 2 * R);
      ctx.beginPath(); ctx.moveTo(cx - R, cy); ctx.lineTo(cx + R, cy); ctx.moveTo(cx, cy - R); ctx.lineTo(cx, cy + R); ctx.lineWidth = w / 800; ctx.stroke(); ctx.restore();
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, 7); ctx.stroke();
    }
  };
  // The point keeps its offset from the finger, so the finger never hides it.
  let off = null;
  cv.onpointerdown = e => { const q = point(e, cv); held = Object.keys(pts).reduce((m, n) => Math.hypot(pts[n].x - q.x, pts[n].y - q.y) < Math.hypot(pts[m].x - q.x, pts[m].y - q.y) ? n : m); off = { x: pts[held].x - q.x, y: pts[held].y - q.y }; cv.setPointerCapture(e.pointerId); paint(); };
  cv.onpointermove = e => { if (!held) return; const q = point(e, cv); pts[held] = { x: Math.max(0, Math.min(1, q.x + off.x)), y: Math.max(0, Math.min(k, q.y + off.y)) }; paint(); };
  cv.onpointerup = cv.onpointercancel = () => { held = null; paint(); };
  const show = latest(async i => { await clip.draw(clip.times[i], img); paint(); });
  on('input[type=range]', 'input', r => show(+r.value));
  on('#ok', 'click', () => {
    const refIn = +$('#ref').value;
    if (!(refIn >= 12 && refIn <= 120)) return alert('Enter a stick length between 12 and 120 inches.');
    if (Math.hypot(pts.a.x - pts.b.x, pts.a.y - pts.b.y) < 0.05) return alert('Move A and B to the two ends of the stick.');
    const cal = { ...pts, k, refM: refIn * 0.0254 };
    if (Math.abs(groundTilt(cal, d)) > 15) return alert('The stick looks steeply tilted. It should lie along the target line, square to the camera.');
    set({ refIn, cal }); run().catch(fail);
  });
  on('#skip', 'click', () => run().catch(fail));
  await show(0);
}
const fail = e => { console.error(e); shoot(e.message || 'Something went wrong with that video.'); };

// Runs fn for the newest value only while an earlier call is still decoding.
function latest(fn) {
  let busy = null, next;
  return v => { next = v; return busy ||= (async () => { try { while (next !== undefined) { const n = next; next = undefined; await fn(n); } } finally { busy = null; } })(); };
}

// ---------- Result ----------
const BONES = [[11, 12], [11, 13], [13, 15], [12, 14], [14, 16], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28]];
const EV = { address: 'Address', top: 'Top', impact: 'Impact', finish: 'Finish' };

async function result(res) {
  const [w, h] = viewCanvas(), id = Date.now(), club = settings.club;
  let i = clip.index(res.events?.impact ?? 0), marking = false;
  screen(`<div class="frame"><canvas width="${w}" height="${h}"></canvas></div>
  <input type="range" id="t" min="0" max="${clip.times.length - 1}" value="${i}" aria-label="Video position">
  <div class="row steps"><button id="p" aria-label="Previous frame">◀</button>${Object.entries(EV).map(([k, n]) => `<button data-ev="${k}">${n}</button>`).join('')}<button id="n" aria-label="Next frame">▶</button></div>
  <div id="mark"></div><div id="data"></div>
  <button class="go" id="next">Next shot</button><button class="go second" id="del">Delete this shot</button>
  <h2>Fix it by hand</h2>
  <p class="soft">Scrub to the right frame first, then:</p>
  <div class="row"><select id="which" aria-label="Position to set">${[['takeaway', 'Takeaway'], ...Object.entries(EV)].map(([k, n]) => `<option value="${k}">${n}</option>`).join('')}</select><button id="setev">Set to this frame</button></div>
  ${res.cal ? '<button class="go second" id="markball">Mark the ball</button>' : ''}
  <label class="f">Clip slowed down by<select id="slow">${[...new Set([1, 2, 4, 8, res.slow])].map(f => `<option value="${f}" ${f === res.slow ? 'selected' : ''}>${f === 1 ? 'Not slowed' : f + '×'}</option>`).join('')}</select></label>
  <p class="soft">Worked out from your downswing time and the slo-mo rate in Setup. If ball speed looks far off, check this first.</p>`);
  const cv = $('canvas'), ctx = cv.getContext('2d');
  const paint = async j => {
    i = j; const t = clip.times[j]; $('#t').value = j;
    if (!(await clip.draw(t, ctx))) return;
    const q = res.poses.length ? poseAt(res.poses, t) : null;
    ctx.lineCap = 'round';
    if (q && Math.abs(q.t - t) < Math.max(clip.dt * 1.5, 0.06 * res.slow) && !marking) {
      ctx.strokeStyle = 'rgba(255,255,255,.85)'; ctx.lineWidth = w / 260; ctx.beginPath();
      for (const [a, b] of BONES) { ctx.moveTo(q.p[a].x * w, q.p[a].y * w); ctx.lineTo(q.p[b].x * w, q.p[b].y * w); } ctx.stroke();
    }
    const tr = res.track?.points || [];
    ctx.strokeStyle = '#ffd21f'; ctx.lineWidth = w / 320;
    if (tr.length > 1 && !marking && t >= (res.events?.impact ?? 0) - clip.dt / 2) { ctx.beginPath(); ctx.moveTo((res.ball || tr[0]).x * w, (res.ball || tr[0]).y * w); tr.forEach(p => ctx.lineTo(p.x * w, p.y * w)); ctx.stroke(); }
    for (const p of tr) if (marking || p.t >= t - clip.dt / 2 && t >= (res.events?.impact ?? 0) - clip.dt / 2) { ctx.beginPath(); ctx.arc(p.x * w, p.y * w, w / 90, 0, 7); ctx.stroke(); }
  };
  const go = latest(paint), step = d => go(Math.max(0, Math.min(clip.times.length - 1, i + d)));
  let sum, thumb = '', gone = false;
  const refresh = async () => {
    sum = summarize(res, { club, altitudeFt: settings.altitudeFt });
    $('#data').innerHTML = dataHtml({ club, view: res.view, ...sum }, res.notes, !!res.cal);
    if (gone || !(sum.shot || sum.swing)) return;
    await saveShot({ id, club, view: res.view, ...sum, thumb }).catch(e => { console.error(e); $('#data').insertAdjacentHTML('afterbegin', '<p class="note err">This shot couldn’t be saved. Your phone may be out of space.</p>'); });
  };
  on('#t', 'input', r => go(+r.value)); on('#p', 'click', () => step(-1)); on('#n', 'click', () => step(1));
  on('[data-ev]', 'click', b => res.events ? go(clip.index(res.events[b.dataset.ev])) : 0);
  on('#slow', 'change', s => { res.slow = +s.value; refresh(); });
  on('#setev', 'click', () => {
    const t = clip.times[i], dflt = { address: clip.times[0], takeaway: clip.times[0], top: t, impact: clip.times.at(-1), finish: clip.times.at(-1) };
    res.events = { ...(res.events || dflt), [$('#which').value]: t };
    const e = res.events; res.notes = e.takeaway < e.top && e.top < e.impact ? [] : ['Positions are out of order. Set takeaway, top and impact so they run in sequence.'];
    refresh(); go(i);
  });
  on('#markball', 'click', b => {
    marking = !marking; b.textContent = marking ? 'Done marking' : 'Mark the ball';
    $('#mark').innerHTML = marking ? '<p class="note">Step to a frame just after impact and tap the ball. Repeat for at least two frames, as far apart as you can.</p>' : '';
    if (marking) { res.track = { points: [] }; res.notes = []; refresh(); $('.frame').scrollIntoView({ block: 'start' }); }
    go(i);
  });
  cv.onpointerdown = e => {
    if (!marking) return;
    const t = clip.times[i]; res.track.points = [...res.track.points.filter(p => p.t !== t), { t, ...point(e, cv) }].sort((a, b) => a.t - b.t);
    refresh(); go(i);
  };
  on('#next', 'click', () => shoot());
  on('#del', 'click', async () => { gone = true; await deleteShot(id); shoot(); });
  await go(i);
  const tc = canvas2d(252, 168), s = Math.max(252 / w, 168 / h); tc.drawImage(cv, (252 - w * s) / 2, (168 - h * s) / 2, w * s, h * s); thumb = tc.canvas.toDataURL('image/jpeg', 0.7);
  await refresh();
}

const fmt = (v, d, u) => (Object.is(+v.toFixed(d), -0) ? 0 : +v.toFixed(d)).toFixed(d) + u;
function dataHtml({ club, view, shot: s, swing: m }, notes = [], hasCal = true) {
  let o = notes.map(n => `<p class="note">${esc(n)}</p>`).join('');
  if (s) o += `<div class="big"><b>${r0(s.carryYd)}</b><span>yd carry, ${esc(club)}<br>give or take ${Math.max(1, r0(s.carryErrYd))}</span></div>
    <div class="stats"><div><small>Ball speed</small><b>${r0(s.ballMph)}</b> <i>mph</i></div><div><small>Launch angle</small><b>${s.launchDeg.toFixed(1)}</b><i>°</i></div>
    <div><small>Club speed (est.)</small><b>${r0(s.clubMph)}</b> <i>mph</i></div><div><small>Peak height (est.)</small><b>${r0(s.apexFt)}</b> <i>ft</i></div></div>
    <p class="soft">Carry uses a typical ${esc(club)} spin of ${(r0(s.spinRpm / 100) * 100).toLocaleString()} rpm, and assumes a straight shot.</p>`;
  else if (view === 'face' && !hasCal) o += '<p class="note">No distance for this one. It needs a slo-mo video with the camera setup step.</p>';
  if (m) {
    const tip = advice(view, m);
    if (tip) o += `<div class="tip"><b>Work on: ${tip.label.toLowerCase()}</b><br>${tip.text}</div>`;
    o += `<h2>Swing</h2><table><tr><th>Measure</th><th>You</th><th>Typical</th></tr>${METRICS[view].filter(([k]) => Number.isFinite(m[k])).map(([k, n, u, d, lo, hi]) =>
      `<tr><td>${n}</td><td class="${m[k] < lo || m[k] > hi ? 'out' : 'in'}">${fmt(m[k], d, u)}</td><td>${k === 'leadArm' ? '150°+' : `${lo} to ${hi}`}</td></tr>`).join('')}
      <tr><td>Backswing</td><td>${m.backswing.toFixed(2)} s</td><td></td></tr><tr><td>Downswing</td><td>${m.downswing.toFixed(2)} s</td><td></td></tr></table>
      <p class="soft" style="margin-top:8px">Body angles from one camera are estimates. Compare your own swings filmed from the same spot.</p>`;
  }
  return o;
}

// ---------- History ----------
async function history() {
  const shots = await allShots().catch(() => []), by = CLUBS.map(c => [c.name, shots.filter(s => s.club === c.name && s.shot)]).filter(([, a]) => a.length);
  const avg = (a, f) => a.reduce((s, x) => s + f(x.shot), 0) / a.length;
  screen(`<h1>Shots</h1>${by.length ? `<table><tr><th>Club</th><th>Avg carry</th><th>Longest</th><th>Shots</th></tr>${by.map(([n, a]) =>
    `<tr><td>${n}</td><td>${r0(avg(a, s => s.carryYd))} yd</td><td>${r0(Math.max(...a.map(s => s.shot.carryYd)))}</td><td>${a.length}</td></tr>`).join('')}</table>` : ''}
  ${shots.length ? '<h2>Latest</h2>' : '<p>Your analyzed shots will show up here, with average carry for each club.</p>'}
  ${shots.slice(0, 100).map(s => `<button class="shot" data-id="${s.id}"><img alt="" src="${s.thumb}"><span><b>${s.shot ? r0(s.shot.carryYd) + ' yd' : 'Swing'}</b> ${esc(s.club)}<br><span class="soft">${new Date(s.id).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}${s.swing ? `, tempo ${s.swing.tempo.toFixed(1)}:1` : ''}</span></span></button>`).join('')}`, { tab: 'history' });
  on('[data-id]', 'click', b => {
    const s = shots.find(x => x.id === +b.dataset.id);
    screen(`<h1>${esc(s.club)}</h1><div class="frame"><img alt="Impact" src="${s.thumb}" style="width:100%;display:block"></div>${dataHtml(s)}<button class="go" id="back">Back to shots</button><button class="go second" id="del">Delete this shot</button>`, { tab: 'history' });
    on('#back', 'click', history); on('#del', 'click', async () => { await deleteShot(s.id); history(); });
  });
}

// ---------- Setup ----------
function setup() {
  screen(`<h1>Setup</h1>
  <label class="f">You swing<select id="hand"><option value="R">Right-handed</option><option value="L">Left-handed</option></select></label>
  <label class="f">Camera slo-mo rate<select id="rate"><option value="240">240 fps</option><option value="120">120 fps</option></select></label>
  <label class="f">Course altitude (ft)<input id="alt" type="number" inputmode="numeric" min="0" max="12000" value="${settings.altitudeFt}"></label>
  <button class="go second" id="recal" ${settings.cal ? '' : 'disabled'}>${settings.cal ? 'Clear camera setup' : 'No camera setup saved'}</button>
  <h2>How good are the numbers?</h2>
  <p>Ball speed and launch angle are measured from the video. Carry is worked out from those plus a typical spin for the club, because the camera can’t see spin.</p>
  <p>It also can’t see direction. A shot that starts well left or right of target will read less accurately.</p>
  <p class="soft">Videos are analyzed on this phone and never uploaded. Shots are saved only in this app on this phone.</p>`, { tab: 'setup' });
  $('#hand').value = settings.hand; $('#rate').value = settings.slomoFps;
  on('#rate', 'change', s => set({ slomoFps: +s.value }));
  on('#hand', 'change', s => { set({ hand: s.value, cal: null }); setup(); });
  on('#alt', 'change', s => set({ altitudeFt: Math.max(0, Math.min(12000, +s.value || 0)) }));
  on('#recal', 'click', () => { set({ cal: null }); setup(); });
}

shoot();
navigator.serviceWorker?.register('sw.js').catch(console.error);
navigator.storage?.persist?.().catch(() => {});
