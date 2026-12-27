// forest.js: one decision tree, then 100 of them. A made-up detection climbs each tree, and each tree votes.
import { onScroll, sharp, ramp, clamp, lerp, reduce } from './scroll.js';
import { isTall, FONT } from './ground.js';

const r = (a, b) => a + Math.random() * (b - a);
const QUESTIONS = [
  () => { const t = Math.round(r(314, 340)); return { ask: `Brighter than ${t} K?`, yes: (d) => d.bright > t }; },
  () => { const t = Math.round(r(4, 14)); return { ask: `Fire power over ${t} MW?`, yes: (d) => d.power > t }; },
  () => { const t = Math.round(r(3, 7)); return { ask: `${t} or more VIIRS nearby?`, yes: (d) => d.viirs >= t }; },
  () => { const t = Math.round(r(1, 3)); return { ask: `${t} or more MODIS nearby?`, yes: (d) => d.modis >= t }; },
  () => ({ ask: 'Confidence above low?', yes: (d) => d.conf !== 'Low' }),
];
/** A tree with three different questions on every path: 7 splits and 8 leaves, growing up from the trunk. */
function makeTree() {
  const nodes = [], kinds = QUESTIONS.slice().sort(() => Math.random() - 0.5);
  for (let i = 0; i < 15; i++) {
    const level = Math.floor(Math.log2(i + 1)), at = i + 1 - 2 ** level, wob = level ? r(-1, 1) : 0;
    nodes.push({ x: (at + 0.5) / 2 ** level + wob * [0, 0.035, 0.028, 0.016][level], y: 0.82 - level * 0.25 + wob * 0.022, ...(level < 3 ? kinds[[0, 1, 2, 3, 4, 3, 1][i]]() : {}) });
  }
  return { nodes, wait: Math.random() };
}
function climb(tree, d) {
  const path = [0]; let yes = 0;
  for (let i = 0; i < 7;) { const y = tree.nodes[i].yes(d); yes += y; i = i * 2 + (y ? 2 : 1); path.push(i); }
  return { path, fire: yes >= 2 };
}
function makeDetection(fire) {
  return {
    bright: Math.round(fire ? r(330, 366) : r(300, 330)), power: +(fire ? r(9, 60) : r(0.6, 8)).toFixed(1),
    conf: fire ? (Math.random() < 0.35 ? 'High' : 'Nominal') : (Math.random() < 0.5 ? 'Low' : 'Nominal'),
    night: Math.random() < 0.4, sensor: Math.random() < 0.75 ? 'VIIRS' : 'MODIS',
    modis: Math.round(fire ? r(1, 6) : r(0, 1.4)), viirs: Math.round(fire ? r(4, 24) : r(0, 4)),
  };
}

const INK = '#1d1d1f', LINE = '#c4c4ca', HOT = '#f26a1b', BLUE = '#0a7aff', HERO = 44;

export function initForest({ section, canvas, card, verdict, button, steps }) {
  const trees = Array.from({ length: 100 }, makeTree);
  let p = 0, d, runs, yes, fire = true, own = 1, raf = 0;

  function next() {
    do { d = makeDetection(fire); runs = trees.map((t) => climb(t, d)); yes = runs.filter((q) => q.fire).length; } while (trees[HERO].nodes.some((q) => q.ask?.includes(d.bright)) || runs[HERO].fire !== fire || (fire ? yes < 74 || yes > 96 : yes < 4 || yes > 28));
    fire = !fire;
    card.innerHTML = [['Brightness', `${d.bright} K`], ['Fire power', `${d.power} MW`], ['Confidence', d.conf], ['Time', d.night ? 'Night' : 'Day'], ['Sensor', d.sensor], ['MODIS nearby', d.modis], ['VIIRS nearby', d.viirs]]
      .map(([k, v]) => `<div><dt>${k}</dt><dd>${v}</dd></div>`).join('');
    verdict.innerHTML = `<b>${yes} of 100</b> trees say real fire, so the forest says <b class="${yes > 50 ? 'hot' : 'blue'}">${yes > 50 ? 'real fire' : 'false alarm'}</b>.`;
  }

  function branch(c, a, b, t, X, Y) {                    // a curve from split to split, drawn up to t
    const x0 = X(a.x), y0 = Y(a.y), x1 = X(b.x), y1 = Y(b.y), cx = lerp(x0, x1, 0.92), cy = lerp(y0, y1, 0.38);
    const qx = lerp(x0, cx, t), qy = lerp(y0, cy, t), ex = lerp(qx, lerp(cx, x1, t), t), ey = lerp(qy, lerp(cy, y1, t), t);
    c.moveTo(x0, y0); c.quadraticCurveTo(qx, qy, ex, ey); return [ex, ey];
  }
  const root = { x: 0.5, y: 1 };

  function draw() {
    const { c, w, h } = sharp(canvas), out = ramp(p, 0.34, 0.52), cols = 10, cw = w / cols, ch = Math.min(h / 10, cw * 0.98);
    // The camera starts on one tree and pulls back until all 100 fit
    const zoom = Math.exp(lerp(Math.log(Math.min(w * 0.96 / (cw * 0.8), h * 0.9 / (ch * 0.84))), 0, out)), hx = (HERO % cols + 0.5) * cw, hy = (Math.floor(HERO / cols) + 0.5) * ch + (h - ch * 10) / 2;
    const fx = lerp(w / 2, hx, out), fy = lerp(h / 2, hy, out);
    const first = clamp((p - 0.05) / 0.23), rest = own < 1 ? own : clamp((p - 0.46) / 0.18);
    c.lineCap = 'round';
    trees.forEach((tree, i) => {
      const x = fx + ((i % cols + 0.5) * cw - hx) * zoom, y = fy + ((Math.floor(i / cols) + 0.5) * ch + (h - ch * 10) / 2 - hy) * zoom, tw = cw * 0.8 * zoom, th = ch * 0.84 * zoom;
      if (x + tw < 0 || x - tw > w || y + th < 0 || y - th > h) return;
      const X = (v) => x + (v - 0.5) * tw, Y = (v) => y + (v - 0.5) * th, N = tree.nodes, hero = i === HERO;
      const go = hero && own >= 1 ? Math.max(first, rest) : clamp(rest * 1.7 - tree.wait * 0.7), climbed = go * 4, { path, fire: says } = runs[i];
      c.globalAlpha = hero ? 1 : ramp(out, 0.15, 0.7);
      c.strokeStyle = LINE; c.lineWidth = lerp(1.6, 0.9, out); c.beginPath(); c.moveTo(X(root.x), Y(root.y)); c.lineTo(X(N[0].x), Y(N[0].y));
      for (let k = 0; k < 7; k++) { branch(c, N[k], N[k * 2 + 1], 1, X, Y); branch(c, N[k], N[k * 2 + 2], 1, X, Y); }
      c.stroke();
      if (climbed <= 0) return;
      // The path this detection takes
      const color = says ? HOT : BLUE; let tip = [X(0.5), lerp(Y(1), Y(N[0].y), clamp(climbed))];
      c.strokeStyle = color; c.lineWidth = lerp(4, 1.9, out); c.beginPath(); c.moveTo(X(0.5), Y(1)); c.lineTo(...tip);
      for (let s = 0; s < 3; s++) { const t = clamp(climbed - 1 - s); if (t) tip = branch(c, N[path[s]], N[path[s + 1]], t, X, Y); }
      c.stroke();
      c.fillStyle = color; c.beginPath(); c.arc(...tip, lerp(8, 3.1, out), 0, 7); c.fill();
      if (!hero || out > 0.4 || own < 1) return;
      // Questions, asked one at a time on the big tree
      c.globalAlpha = 1 - ramp(out, 0, 0.3); const tall = w < 480;
      for (let s = 0; s < 3; s++) {
        const a = clamp((climbed - 0.75 - s) * 3); if (!a) continue;
        const q = N[path[s]], right = path[s + 1] % 2 === 0, away = right ? -1 : 1, qx = X(q.x), qy = Y(q.y);
        c.globalAlpha = a * (1 - ramp(out, 0, 0.3)); c.fillStyle = '#fff'; c.strokeStyle = color; c.lineWidth = 3; c.beginPath(); c.arc(qx, qy, 6, 0, 7); c.fill(); c.stroke();
        c.font = `600 ${tall ? 13 : 17}px ${FONT}`; const long = c.measureText(q.ask).width + 24, fits = (sd) => (sd > 0 ? qx + long < w : qx - long > 0);      // swap sides if the question won't fit
        const text = (t, font, col, dy) => { c.font = `${font} ${FONT}`; c.fillStyle = col; const tw2 = c.measureText(t).width, side = fits(away) || !fits(-away) ? away : -away, at = clamp(qx + side * 20, side < 0 ? tw2 + 4 : 4, side < 0 ? w - 4 : w - tw2 - 4); c.textAlign = side < 0 ? 'right' : 'left'; c.lineWidth = 6; c.strokeStyle = '#f5f5f7'; c.strokeText(t, at, qy + dy); c.fillText(t, at, qy + dy); };
        c.lineJoin = 'round'; text(q.ask, `600 ${tall ? 13 : 17}px`, INK, 1); if (climbed > s + 1.1) text(right ? 'Yes' : 'No', `400 ${tall ? 12 : 15}px`, '#6e6e73', tall ? 18 : 23);
      }
      const end = clamp((climbed - 3.8) * 5);
      if (end) { c.globalAlpha = end * (1 - ramp(out, 0, 0.3)); c.textAlign = 'center'; c.font = `600 ${tall ? 14 : 19}px ${FONT}`; c.fillStyle = says ? '#c24400' : BLUE; const t = says ? 'Real fire' : 'False alarm', m = c.measureText(t).width / 2 + 4; c.fillText(t, clamp(tip[0], m, w - m), tip[1] - 20); }
    });
    c.globalAlpha = 1;
  }

  button.addEventListener('click', () => {
    next(); if (reduce) return draw();
    const t0 = performance.now(); cancelAnimationFrame(raf); own = 0; verdict.style.opacity = 0;
    const step = (t) => { own = clamp((t - t0) / 1700); draw(); verdict.style.opacity = ramp(own, 0.86, 1); if (own < 1) raf = requestAnimationFrame(step); };
    raf = requestAnimationFrame(step);
  });
  next();
  new ResizeObserver(draw).observe(canvas);
  onScroll(section, (v) => { p = v; steps(v); draw(); }, { pinned: true });
}
