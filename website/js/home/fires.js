// fires.js: the 137 real 2021 fires, each drawn as its true burned shape. They start on the map, then line up by size.
import { onScroll, sharp, ramp, clamp, lerp } from './scroll.js';
import { loadSeason } from './season.js';
import { picture, drawGround, room, isTall, FONT } from './ground.js';

const GROUPS = [{ min: 1000, name: '1,000 acres or more' }, { min: 100, name: '100 to 999 acres' }, { min: 0, name: 'Under 100 acres' }];
const AREA = [-900, 1000, -800, 850];                   // must match tools/export_season.py

export async function initFires({ section, canvas, tip, steps }) {
  let p = 0, fires = null, ground = null, state = null, over = null, spots = [], plan = null;
  onScroll(section, (v) => { p = v; steps(v); if (fires) draw(); }, { pinned: true });
  const [{ info }, shapes] = await Promise.all([loadSeason(), fetch('data/season/shapes.json').then((r) => r.json())]);

  fires = info.fires.map(([name, acres, seen, kept, x, y], i) => {
    const [size, rings] = shapes[i], path = new Path2D(); let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const g of rings) { for (let k = 0; k < g.length; k += 2) { const a = g[k] / 1000, b = -g[k + 1] / 1000; k ? path.lineTo(a, b) : path.moveTo(a, b); x0 = Math.min(x0, a); x1 = Math.max(x1, a); y0 = Math.min(y0, b); y1 = Math.max(y1, b); } path.closePath(); }
    const long = Math.max(x1 - x0, y1 - y0);
    return { name, acres, seen, x, y, size, path, caught: kept > 0, g: acres >= 1000 ? 0 : acres >= 100 ? 1 : 2, r: 2.6 + 4.4 * Math.log10(acres + 1), long, w: (x1 - x0) / long, h: (y1 - y0) / long, mx: (x0 + x1) / 2, my: (y0 + y1) / 2 };
  });
  const groups = GROUPS.map((g, i) => { const list = fires.filter((f) => f.g === i); return { ...g, list, caught: list.filter((f) => f.caught).length }; });
  const missed = fires.filter((f) => !f.caught); missed.slice().reverse().forEach((f, i) => { f.turn = i / missed.length; });
  state = (() => { let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; const path = new Path2D(); for (const r of info.outline) { for (let i = 0; i < r.length; i += 2) { i ? path.lineTo(r[i], -r[i + 1]) : path.moveTo(r[i], -r[i + 1]); x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); } path.closePath(); } return { path, x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: x1 - x0, h: y1 - y0 }; })();

  /** Lines the fires up in rows, biggest first, as large as the space allows. */
  function layout(w, h) {
    const box = room(w, h), tall = isTall(w, h); if (tall) box.h = h * 0.52;
    const head = tall ? 28 : 40, between = tall ? 14 : 26, side = (f, k) => f.r * k * [1, 0.95, 1.1][f.g];
    const flow = (k) => {
      let y = box.y, lonely = false; const at = [], tops = [];
      groups.forEach((g, gi) => {
        tops.push(y); y += head; let row = [], used = 0; const gap = [k * 5, k * 4.5, k * 4.5][gi];
        const end = () => { const high = Math.max(...row.map((f) => side(f, k) * f.h)); let x = box.x; for (const f of row) { const s = side(f, k); at.push([f, x + s * f.w / 2, y + high / 2, s]); x += s * f.w + gap; } y += high + gap * 0.9; row = []; used = 0; };
        for (const f of g.list) { const s = side(f, k) * f.w; if (used + s > box.w && row.length) end(); row.push(f); used += s + gap; }
        lonely ||= row.length < 4; end(); y += between;
      });
      return { at, tops, lonely, high: y - between - box.y };
    };
    let a = 0.2, b = 9; for (let i = 0; i < 24; i++) { const m = (a + b) / 2; flow(m).high <= box.h ? (a = m) : (b = m); }
    for (let i = 0; i < 40 && flow(a).lonely; i++) a *= 0.994;            // don't leave one or two fires alone on a row
    const done = flow(a), slack = (box.h - done.high) / 2; for (const [f, x, y, s] of done.at) f.line = { x, y: y + slack, s };
    return { key: `${w}x${h}`, box, tall, tops: done.tops.map((t) => t + slack) };
  }

  function draw() {
    const { c, w, h } = sharp(canvas); if (plan?.key !== `${w}x${h}`) plan = layout(w, h);
    const box = plan.box, k = Math.min(box.w / state.w, box.h * 1.04 / state.h), v = { k, x: box.x + box.w / 2 - state.x * k, y: box.y + box.h / 2 + state.y * k };
    const appear = clamp(p / 0.12), fly = clamp((p - 0.25) / 0.24), out = clamp((p - 0.47) / 0.15), label = ramp(p, 0.62, 0.70), map = 1 - ramp(fly, 0, 0.7);
    if (map) {
      drawGround(c, ground, AREA, v, map);
      const west = Math.max(0, v.x + AREA[0] * k), fade = c.createLinearGradient(west, 0, west + w * 0.3, 0); fade.addColorStop(0, '#000'); fade.addColorStop(1, 'transparent');   // hide the picture's edge
      if (!plan.tall) { c.fillStyle = fade; c.fillRect(0, 0, west + w * 0.3, h); }
      else { const low = c.createLinearGradient(0, h * 0.5, 0, h * 0.64); low.addColorStop(0, 'transparent'); low.addColorStop(1, '#000'); c.fillStyle = low; c.fillRect(0, h * 0.5, w, h * 0.5); }
      c.save(); c.translate(v.x, v.y); c.scale(k, k); c.globalAlpha = map * 0.4; c.strokeStyle = '#fff'; c.lineWidth = 1 / k; c.stroke(state.path); c.restore();
    }
    spots = [];
    fires.forEach((f, i) => {
      const s = ramp(appear, (i / fires.length) * 0.6, (i / fires.length) * 0.6 + 0.4); if (!s) return;
      const late = (i / fires.length) * 0.4, t = ramp(fly, late, late + 0.6), gone = f.caught ? 0 : ramp(out, f.turn * 0.75, f.turn * 0.75 + 0.25);
      const real = Math.max(f.size * k * f.long, 3.4), side = lerp(real, f.line.s, t), z = side / f.long;     // true size on the map, squeezed in the lineup
      const mx = v.x + f.x * k + f.mx * f.size * k, my = v.y - f.y * k + f.my * f.size * k, x = lerp(mx, f.line.x, t), y = lerp(my, f.line.y, t) - Math.sin(t * Math.PI) * h * 0.05;
      spots.push({ x, y, r: Math.max(side / 2, 7), f });
      c.save(); c.translate(x, y); c.scale(z, z); c.translate(-f.mx, -f.my);
      if (gone < 1) { c.globalAlpha = s * (1 - gone); c.fillStyle = f === over ? '#ffb27a' : '#ff7426'; c.fill(f.path); }
      if (gone > 0) { c.globalAlpha = s * gone; c.strokeStyle = f === over ? '#c9e0ff' : '#4a9dff'; c.lineWidth = 1.3 / z; c.lineJoin = 'round'; c.stroke(f.path); }
      c.restore();
    });
    c.globalAlpha = 1;
    if (label) groups.forEach((g, i) => {
      const y = plan.tops[i] + (plan.tall ? 14 : 18), a = `Caught ${g.caught} of ${g.list.length}`; c.globalAlpha = label; c.textAlign = 'left';
      c.font = `600 ${plan.tall ? 13 : 17}px ${FONT}`; c.fillStyle = '#f5f5f7'; c.fillText(a, box.x, y); const wide = c.measureText(a).width;
      c.font = `400 ${plan.tall ? 13 : 17}px ${FONT}`; c.fillStyle = '#a1a1a6'; c.fillText(g.name, box.x + wide + 10, y);
    });
    c.globalAlpha = 1;
  }

  canvas.addEventListener('pointermove', (e) => {
    const b = canvas.getBoundingClientRect(), x = e.clientX - b.left, y = e.clientY - b.top; let hit = null, best = 1.15;
    for (const s of spots) { const q = Math.hypot(s.x - x, s.y - y) / s.r; if (q < best) { best = q; hit = s; } }
    if (hit?.f !== over) { over = hit?.f ?? null; draw(); }
    tip.hidden = !hit;
    if (hit) {
      tip.innerHTML = `<b>${hit.f.name} Fire</b><span>${hit.f.acres.toLocaleString('en-US')} acres</span><span>${hit.f.seen.toLocaleString('en-US')} ${hit.f.seen === 1 ? 'detection' : 'detections'}</span><span>${hit.f.caught ? 'Caught' : 'Missed'}</span>`;
      const under = hit.y - hit.r < 175;                   // no room above, so show it below
      tip.style.transform = `translate(${clamp(hit.x, 100, b.width - 100)}px, ${under ? hit.y + hit.r + 10 : hit.y - hit.r - 10}px) translate(-50%, ${under ? 0 : -100}%)`;
    }
  });
  canvas.addEventListener('pointerleave', () => { over = null; tip.hidden = true; draw(); });
  new ResizeObserver(draw).observe(canvas);
  ground = await picture('data/season/relief.jpg'); draw();
}
