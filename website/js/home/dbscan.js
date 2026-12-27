// dbscan.js: DBSCAN, step by step, on 546 real detections around Yosemite. Then you can change its settings.
// Same algorithm and settings as dbscan.py: 2 km reach, 10 detections, and one day counts as 1 km.
import { onScroll, sharp, ramp, clamp, lerp, reduce } from './scroll.js';
import { picture, drawGround, room, isTall, glow, ember, FONT } from './ground.js';

const FINAL = { eps: 2, min: 10 }, START = [4, 39, 100, 119];    // START must match tools/export_season.py
const FIRST = [25.596, 109.63, 284.2];                  // where the lesson starts: a Tiltill Fire detection with others all around it (km, km, hours)

export async function initDbscan({ section, canvas, steps }) {
  const $ = (id) => section.querySelector(id), eps = $('#db-eps'), min = $('#db-min');
  let p = 0, data = null, ground = null, close = null, on = null, goal = null, raf = 0;
  // Words and scrolling work right away. The map joins in once it has loaded.
  onScroll(section, (v) => { p = v; steps(v); if (data) draw(); }, { pinned: true });
  data = prepare(await (await fetch('data/season/place.json')).json());
  const { P, n, near, start, first, tree, order, last } = data;
  goal = new Float32Array(n); on = new Float32Array(n);

  function prepare({ box, fires, points }) {
    const P = points.map(([x, y, h, real, , fire, power]) => ({ x, y, h, real, fire, v: clamp((power - 25) / 95) })), n = P.length;
    const far = new Float32Array(n * n);
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) far[i * n + j] = Math.hypot(P[i].x - P[j].x, P[i].y - P[j].y, (P[i].h - P[j].h) / 24);
    /** The algorithm. Returns a group number for each detection, or -1 for the ones left out. */
    function near(e, m) {
      const nb = P.map((_, i) => { const out = []; for (let j = 0; j < n; j++) if (far[i * n + j] <= e) out.push(j); return out; });
      const group = new Int16Array(n).fill(-1); let count = 0;
      for (let i = 0; i < n; i++) {
        if (group[i] !== -1 || nb[i].length < m) continue;      // nb[i] includes the detection itself, like scikit-learn
        const queue = [i]; group[i] = count;
        while (queue.length) { const k = queue.pop(); if (nb[k].length < m) continue; for (const j of nb[k]) if (group[j] === -1) { group[j] = count; queue.push(j); } }
        count++;
      }
      return { group, nb, count };
    }
    const res = near(FINAL.eps, FINAL.min);
    const away = (q) => Math.hypot(q.x - FIRST[0], q.y - FIRST[1], q.h - FIRST[2]), start = P.reduce((b, q, i) => (away(q) < away(P[b]) ? i : b), 0);
    const inside = res.nb[start].slice().sort((a, b) => far[start * n + a] - far[start * n + b]);
    // How each group spreads: every detection is reached from the closest member that's allowed to pull it in.
    const tree = new Int16Array(n).fill(-1), order = new Float32Array(n).fill(-1);
    for (let g = 0; g < res.count; g++) {
      const s = g === res.group[start] ? start : P.findIndex((_, i) => res.group[i] === g && res.nb[i].length >= FINAL.min);
      const best = new Float32Array(n).fill(9), from = new Int16Array(n).fill(-1), done = new Uint8Array(n); best[s] = 0; order[s] = 0;
      for (; ;) {
        let k = -1; for (let i = 0; i < n; i++) if (!done[i] && best[i] <= FINAL.eps && (k < 0 || best[i] < best[k])) k = i;
        if (k < 0) break;
        done[k] = 1; tree[k] = from[k]; if (from[k] >= 0) order[k] = order[from[k]] + best[k];
        if (res.nb[k].length >= FINAL.min) for (const j of res.nb[k]) if (!done[j] && far[k * n + j] < best[j]) { best[j] = far[k * n + j]; from[j] = k; }
      }
      const top = Math.max(...P.map((_, i) => (done[i] ? order[i] : 0))); for (let i = 0; i < n; i++) if (done[i]) order[i] /= top;
    }
    // How crowded each spot is, so busy areas glow without washing out
    P.forEach((q) => { q.busy = clamp(P.filter((o) => Math.hypot(o.x - q.x, o.y - q.y) < 0.45).length / 26); });
    const names = fires.map((name, f) => { const q = P.filter((a) => a.fire === f); return { name, x: q.reduce((a, b) => a + b.x, 0) / q.length, y: Math.min(...q.map((a) => a.y)) }; });
    return { box, P, n, near, res, start, first: P[start], inside, tree, order, names, last: Math.max(...P.map((q) => q.h)) };
  }

  const HOT = ember([[0, '255,244,220', 1], [0.09, '255,214,150', 1], [0.17, '255,138,52', 0.85], [0.34, '255,92,20', 0.32], [0.62, '255,70,10', 0.08], [1, '255,60,0', 0]]);
  const COOL = ember([[0, '225,240,255', 1], [0.08, '170,210,255', 1], [0.17, '74,157,255', 0.9], [0.38, '50,130,255', 0.3], [0.66, '40,110,255', 0.08], [1, '30,90,255', 0]]);
  const HEAT = glow('255,92,22', [[0, 1], [0.3, 0.8], [0.62, 0.28], [1, 0]]);
  /** Where the map sits: close in on the first detection, then back until every fire fits. */
  function camera(w, h, t) {
    const r = room(w, h), tall = isTall(w, h), a = { x: r.x + r.w / 2, y: r.y + r.h / 2 }, ka = Math.min(r.w, r.h) / (tall ? 5.6 : 7.6);
    const all = { x0: 5, x1: 54, y0: 88, y1: 114 }, kb = Math.min(r.w / (all.x1 - all.x0), r.h / (all.y1 - all.y0));
    const b = { x: r.x + r.w / 2 + (first.x - (all.x0 + all.x1) / 2) * kb, y: r.y + r.h / 2 - (first.y - (all.y0 + all.y1) / 2) * kb };
    const k = Math.exp(lerp(Math.log(ka), Math.log(kb), t));
    return { k, x: lerp(a.x, b.x, t) - first.x * k, y: lerp(a.y, b.y, t) + first.y * k };
  }

  function draw() {
    const { c, w, h } = sharp(canvas), tall = isTall(w, h), play = p > 0.85;
    const circle = ramp(p, 0.03, 0.16), count = clamp((p - 0.21) / 0.12), grow = clamp((p - 0.40) / 0.22), back = ramp(p, 0.40, 0.62), drop = ramp(p, 0.65, 0.74), names = ramp(p, 0.68, 0.76);
    const v = camera(w, h, back), X = (q) => v.x + q.x * v.k, Y = (q) => v.y - q.y * v.k;
    drawGround(c, ground, data.box, v); drawGround(c, close, START, v, 1 - ramp(back, 0.14, 0.40));
    const small = lerp(tall ? 1.7 : 2.4, tall ? 1.1 : 1.5, back);

    // What each detection is doing right now: how visible, how much part of a group, how much removed
    const seen = new Float32Array(n), hot = new Float32Array(n), lost = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const q = P[i], counted = data.inside.indexOf(i), join = order[i] < 0 ? 0 : clamp((grow * 1.12 - order[i]) * 9);
      // At first, only the ones close in time. The rest appear just before the group reaches them.
      const early = Math.abs(q.h - first.h) < 48 && (counted >= 0 || Math.hypot(q.x - first.x, q.y - first.y) > FINAL.eps);
      seen[i] = Math.max(early ? 1 : 0, order[i] < 0 ? clamp((grow * 1.7 - q.h / last * 0.7) * 5) : clamp((grow * 1.12 - order[i] + 0.035) * 20) * clamp(grow * 20));
      if (play) { hot[i] = on[i]; lost[i] = 1 - on[i]; seen[i] = 1; continue; }
      hot[i] = Math.max(i === start ? circle : 0, counted < 0 ? 0 : clamp(count * data.inside.length - counted), join);
      lost[i] = order[i] < 0 ? drop : 0;
    }

    // The first circle: everything outside it dims, and a line reaches out to each detection as it's counted
    const ring = play ? 0 : circle * (1 - ramp(p, 0.40, 0.50)), fx = X(first), fy = Y(first), R = FINAL.eps * v.k * circle;
    if (ring) {
      c.fillStyle = `rgba(0,0,0,${0.56 * ring})`; c.beginPath(); c.rect(0, 0, w, h); c.moveTo(fx + R, fy); c.arc(fx, fy, R, 0, Math.PI * 2, true); c.closePath(); c.fill();
      c.strokeStyle = `rgba(255,170,110,${0.34 * ring})`; c.lineWidth = 1; c.beginPath();
      data.inside.forEach((i, k) => { const t = clamp(count * data.inside.length - k); if (t && i !== start) { c.moveTo(fx, fy); c.lineTo(lerp(fx, X(P[i]), t), lerp(fy, Y(P[i]), t)); } });
      c.stroke();
    }

    // Links from member to member, so you can see the group spread
    const links = play ? 0 : clamp(grow * 8) * lerp(0.4, 0, ramp(back, 0.2, 0.9));
    if (links) {
      c.lineWidth = lerp(1.4, 0.8, back); c.strokeStyle = `rgba(255,122,40,${links})`; c.beginPath();
      for (let i = 0; i < n; i++) if (tree[i] >= 0) { const t = clamp((grow * 1.12 - order[i]) * 9); if (t) { const a = P[tree[i]], b = P[i]; c.moveTo(X(a), Y(a)); c.lineTo(lerp(X(a), X(b), t), lerp(Y(a), Y(b), t)); } }
      c.stroke();
    }

    // Not part of anything yet: a small pale point
    for (let i = 0; i < n; i++) {
      const a = seen[i] * (1 - Math.max(hot[i], lost[i])); if (a < 0.02) continue;
      c.globalAlpha = a * 0.85; c.fillStyle = '#e9e9ee'; c.beginPath(); c.arc(X(P[i]), Y(P[i]), small, 0, 7); c.fill();
    }
    // In a group: an ember up close, melting into one field of heat from far away. Removed: a blue one.
    c.globalCompositeOperation = 'lighter';
    const stamp = (im, q, size, a) => { if (a > 0.01) { c.globalAlpha = Math.min(1, a); c.drawImage(im, X(q) - size, Y(q) - size, size * 2, size * 2); } };
    const near1 = 1 - ramp(back, 0.08, 0.48), wide = tall ? 13 : 19, field = Math.max(tall ? 4.6 : 6.2, 0.36 * v.k * back);
    for (let i = 0; i < n; i++) {
      const q = P[i], on1 = seen[i] * hot[i], spark = play || order[i] < 0 ? 0 : Math.exp(-Math.abs((grow * 1.12 - order[i]) * 9 - 0.8) * 1.6) * clamp(grow * 12);
      if (on1 > 0.02) {
        const big = i === start && !play ? 1 + 0.5 * near1 : 1;
        stamp(HOT, q, wide * (0.72 + 0.5 * q.v) * big, on1 * near1 * lerp(1, 0.4, q.busy * clamp(grow * 5)));
        stamp(HEAT, q, field, on1 * (1 - near1) * lerp(0.95, tall ? 0.075 : 0.17, q.busy) * (0.7 + 0.6 * q.v));
        if (spark > 0.05) stamp(HOT, q, lerp(wide * 1.5, 9, back), spark * lerp(0.8, 0.42, back) * lerp(1, 0.55, q.busy));      // catches light as the group reaches it
      }
    }
    c.globalCompositeOperation = 'source-over';           // blue has to stay blue, even on top of a fire
    for (let i = 0; i < n; i++) if (lost[i] > 0.02) stamp(COOL, P[i], (tall ? 11 : 16) * (0.8 + 0.2 * lost[i]), lost[i]);
    c.globalAlpha = 1;

    // The circle's edge, its reach and the count
    if (ring) {
      const side = fx + R + (tall ? 12 : 24);
      c.globalAlpha = ring; c.strokeStyle = '#fff'; c.lineWidth = 1.5; c.beginPath(); c.arc(fx, fy, R, 0, 7); c.stroke();
      const reach = ring * (1 - ramp(p, 0.18, 0.21)); c.textAlign = 'center'; c.fillStyle = '#fff';
      if (reach) { c.globalAlpha = reach; c.beginPath(); c.moveTo(fx, fy); c.lineTo(fx + R, fy); c.stroke(); c.textAlign = 'left'; c.font = `600 ${tall ? 14 : 19}px ${FONT}`; c.fillText('2 km', side, fy + 6); }
      if (count > 0) {
        c.globalAlpha = ring * clamp(count * 8); c.textAlign = tall ? 'center' : 'left'; const nx = tall ? fx : side, ny = tall ? fy - R - 28 : fy + 8;
        c.font = `600 ${tall ? 34 : 60}px ${FONT}`; c.fillText(`${Math.max(1, Math.ceil(count * data.inside.length))}`, nx, ny);
        c.font = `400 ${tall ? 13 : 17}px ${FONT}`; c.fillStyle = '#c7c7cc'; c.fillText('inside', nx, ny + (tall ? 17 : 28));
      }
      c.globalAlpha = 1;
    }
    // The real fires in this area
    if (names || play) {
      const caught = play ? fireState() : [1, 1, 0]; c.textAlign = 'center'; c.globalAlpha = play ? 1 : names;
      data.names.forEach((f, i) => {
        const y = Y(f) + (tall ? 22 : 30); c.font = `600 ${tall ? 12 : 15}px ${FONT}`; c.fillStyle = '#f5f5f7'; c.fillText(`${f.name} Fire`, X(f), y);
        c.font = `400 ${tall ? 11 : 13}px ${FONT}`; c.fillStyle = caught[i] ? '#a1a1a6' : '#7db8ff'; c.fillText(caught[i] ? 'Caught' : 'Missed', X(f), y + (tall ? 14 : 18));
      });
      c.globalAlpha = 1;
    }
  }

  // ---------------------------------------------------------------- your settings
  const fireState = () => data.names.map((_, f) => (P.some((q, i) => q.fire === f && goal[i]) ? 1 : 0));
  function run() {
    const { group } = near(+eps.value, +min.value); for (let i = 0; i < n; i++) goal[i] = group[i] === -1 ? 0 : 1;
    const real = P.filter((q) => q.real).length, cut = P.filter((q, i) => !q.real && !goal[i]).length, lost = P.filter((q, i) => q.real && !goal[i]).length;
    $('#db-eps-out').textContent = `${(+eps.value).toFixed(1)} km`; $('#db-min-out').textContent = min.value;
    $('#db-cut').textContent = `${cut} of ${n - real}`; $('#db-lost').textContent = `${lost} of ${real}`; $('#db-fires').textContent = `${fireState().reduce((a, b) => a + b)} of ${data.names.length}`;
    raf ||= requestAnimationFrame(settle);
  }
  function settle() {
    let busy = false;
    for (let i = 0; i < n; i++) { on[i] = reduce ? goal[i] : on[i] + (goal[i] - on[i]) * 0.2; if (Math.abs(goal[i] - on[i]) > 0.01) busy = true; else on[i] = goal[i]; }
    draw(); raf = busy ? requestAnimationFrame(settle) : 0;
  }
  for (const i of [eps, min]) i.addEventListener('input', run);
  $('#db-reset').addEventListener('click', () => { eps.value = FINAL.eps; min.value = FINAL.min; run(); });
  run(); on.set(goal);
  new ResizeObserver(draw).observe(canvas);
  [ground, close] = await Promise.all(['place', 'start'].map((f) => picture(`data/season/${f}.webp`))); draw();
}
