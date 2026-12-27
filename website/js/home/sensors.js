// sensors.js: the Dixie Fire on one day, seen by each sensor. A line wipes from one to the other, then you can drag it.
import { onScroll, sharp, ramp, clamp, lerp } from './scroll.js';
import { loadSeason, REAL, VIIRS } from './season.js';
import { picture, drawGround, room, isTall, glow, FONT } from './ground.js';

const DAY = 65;                                       // August 5, 2021
const FIRE = { x: -94, y: 366, size: 57 };            // km: middle of the fire and how much to show
const BOX = [-190, -30, 312, 420];                    // must match SENSORS in tools/export_season.py

export async function initSensors({ section, canvas, slider, steps }) {
  let p = 0, line = 0.5, held = false, ground = null, layers = null, size = '';
  const s = await loadSeason(), list = { modis: [], viirs: [] };
  for (let i = 0; i < s.n; i++) if (s.day[i] === DAY && s.flags[i] & REAL) list[s.flags[i] & VIIRS ? 'viirs' : 'modis'].push(i);

  function place(w, h) {
    const r = room(w, h), k = Math.min(r.w, r.h) / FIRE.size;
    return { r, k, x: r.x + r.w / 2 - FIRE.x * k, y: r.y + r.h / 2 + FIRE.y * k };
  }
  /** Each detection is a glow about as wide as its pixel. Overlapping glows add up, so busy areas get brighter. */
  function layer(ids, side, strength, w, h, v) {
    const cv = document.createElement('canvas'), q = Math.min(devicePixelRatio || 1, 2); cv.width = w * q; cv.height = h * q;
    const c = cv.getContext('2d'), dot = glow('255,92,22', [[0, 1], [0.3, 0.86], [0.62, 0.3], [1, 0]]), a = side * 1.9 * v.k * q;
    c.globalCompositeOperation = 'lighter';
    for (const i of ids) { c.globalAlpha = strength * (0.5 + 0.5 * s.power[i] / 255); c.drawImage(dot, (v.x + s.x[i] * v.k) * q - a / 2, (v.y - s.y[i] * v.k) * q - a / 2, a, a); }
    return cv;
  }

  function draw() {
    const { c, w, h } = sharp(canvas), v = place(w, h), tall = isTall(w, h);
    if (size !== `${w}x${h}`) { size = `${w}x${h}`; layers = { modis: layer(list.modis, 1, 0.5, w, h, v), viirs: layer(list.viirs, 0.375, 1, w, h, v) }; }
    const on = ramp(p, 0, 0.12), wipe = ramp(p, 0.32, 0.72);
    const x = lerp(w + 60, v.r.x + v.r.w * line, wipe);
    drawGround(c, ground, BOX, v);
    const half = (im, from, to) => { if (to <= from) return; c.save(); c.beginPath(); c.rect(from, 0, to - from, h); c.clip(); c.globalCompositeOperation = 'lighter'; c.globalAlpha = on; c.drawImage(im, 0, 0, w, h); c.restore(); };
    half(layers.modis, 0, x); half(layers.viirs, x, w);

    // The names travel with the line
    const y = tall ? 82 : 96, name = (t, sub, at, side, a) => {
      if (a <= 0) return; c.globalAlpha = a; c.textAlign = side;
      c.font = `600 ${tall ? 15 : 19}px ${FONT}`; c.fillStyle = '#f5f5f7'; c.fillText(t, at, y);
      c.font = `400 ${tall ? 12 : 14}px ${FONT}`; c.fillStyle = '#a1a1a6'; c.fillText(sub, at, y + (tall ? 17 : 21)); c.globalAlpha = 1;
    };
    name('MODIS', '1 km pixels', Math.min(x - 18, w - (tall ? 18 : 40)), 'right', on);
    name('VIIRS', '375 m pixels', x + 18, 'left', ramp(wipe, 0.05, 0.3));
    if (wipe > 0) {
      c.fillStyle = 'rgba(255,255,255,.85)'; c.fillRect(x - 0.75, 0, 1.5, tall ? v.r.y + v.r.h + 10 : h);
      const grip = ramp(p, 0.72, 0.78), gy = v.r.y + v.r.h / 2;
      if (grip) {
        c.globalAlpha = grip; c.fillStyle = '#fff'; c.beginPath(); c.arc(x, gy, held ? 21 : 18, 0, 7); c.fill();
        c.strokeStyle = '#1d1d1f'; c.lineWidth = 2; c.lineCap = c.lineJoin = 'round';
        for (const d of [-1, 1]) { c.beginPath(); c.moveTo(x + d * 5, gy - 4.5); c.lineTo(x + d * 9.5, gy); c.lineTo(x + d * 5, gy + 4.5); c.stroke(); }
        c.globalAlpha = 1;
      }
    }
  }
  const lineX = () => { const v = place(canvas.clientWidth, canvas.clientHeight); return v.r.x + v.r.w * line; };
  const move = (px) => { const v = place(canvas.clientWidth, canvas.clientHeight); line = clamp((px - v.r.x) / v.r.w); slider.value = Math.round(line * 100); draw(); };
  const ready = () => p > 0.72;
  canvas.addEventListener('pointerdown', (e) => { if (ready() && Math.abs(e.offsetX - lineX()) < 40) { held = true; canvas.setPointerCapture(e.pointerId); move(e.offsetX); } });
  canvas.addEventListener('pointermove', (e) => { canvas.style.cursor = ready() && (held || Math.abs(e.offsetX - lineX()) < 40) ? 'ew-resize' : ''; if (held) move(e.offsetX); });
  for (const t of ['pointerup', 'pointercancel']) canvas.addEventListener(t, () => { if (held) { held = false; draw(); } });
  slider.addEventListener('input', () => { line = slider.value / 100; draw(); });

  new ResizeObserver(draw).observe(canvas);
  onScroll(section, (q) => { p = q; steps(q); draw(); }, { pinned: true });
  ground = await picture('data/season/sensors.webp'); draw();
}
