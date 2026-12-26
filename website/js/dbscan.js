// dbscan.js: a small teaching demo of DBSCAN with made-up detections on an 18 x 10 km map.
// It runs the real algorithm, but on position only. The experiment also uses time.

const W = 18, H = 10;                       // map size in km
const FINAL = { eps: 2, min: 10 };          // the settings used in the experiment

/** Returns a group number for each point, or -1 for points left out of every group. */
export function dbscan(points, eps, min) {
  const near = points.map((p) => points.flatMap((q, j) => (Math.hypot(p.x - q.x, p.y - q.y) <= eps ? [j] : [])));
  const group = points.map(() => -1);
  let n = 0;
  points.forEach((_, i) => {
    if (group[i] !== -1 || near[i].length < min) return;   // near[i] includes the point itself, like scikit-learn
    const queue = [i];
    group[i] = n;
    while (queue.length) {
      const k = queue.pop();
      if (near[k].length < min) continue;                  // an edge point joins, but doesn't spread the group
      for (const j of near[k]) if (group[j] === -1) { group[j] = n; queue.push(j); }
    }
    n++;
  });
  return { group, count: n, near };
}

const rand = (a, b) => a + Math.random() * (b - a);
const bell = () => (Math.random() + Math.random() + Math.random() - 1.5) / 1.5;

function makeMap() {
  const flip = Math.random() < 0.5, side = (x) => (flip ? W - x : x);
  const fires = [
    { name: 'Fire', x: side(rand(3.6, 4.4)), y: rand(3.2, 4), rx: 2.1, ry: 1.7, n: 34 },
    { name: 'Fire', x: side(rand(13.2, 14)), y: rand(6.4, 7), rx: 1.7, ry: 1.5, n: 22 },
    { name: 'Small fire', x: side(rand(11, 12.4)), y: rand(1.7, 2.2), rx: 0.8, ry: 0.7, n: 5 },
  ];
  const points = fires.flatMap((f, i) => Array.from({ length: f.n }, () => ({ x: f.x + bell() * f.rx, y: f.y + bell() * f.ry, fire: i })));
  for (let tries = 0, left = 13; left && tries < 4000; tries++) {
    const p = { x: rand(0.6, W - 0.6), y: rand(0.6, H - 0.6), fire: -1 };
    const clear = fires.every((f) => Math.hypot(p.x - f.x, p.y - f.y) > Math.max(f.rx, f.ry) + 1.3)
      && points.every((q) => q.fire !== -1 || Math.hypot(p.x - q.x, p.y - q.y) > 1.1);
    if (clear) { points.push(p); left--; }
  }
  return { fires, points };
}

export function initDbscan({ canvas, eps, min, epsOut, minOut, read, reset, fresh }) {
  const ctx = canvas.getContext('2d');
  let map, result, hover = -1, scale = 1;

  const caught = () => map.fires.filter((_, i) => map.points.some((p, k) => p.fire === i && result.group[k] !== -1)).length;

  function newMap() {
    // Keep only maps where the final settings give the lesson: two fires found, the small one lost.
    for (let i = 0; i < 200; i++) {
      map = makeMap();
      result = dbscan(map.points, FINAL.eps, FINAL.min);
      const smallLost = map.points.every((p, k) => p.fire !== 2 || result.group[k] === -1);
      if (result.count === 2 && smallLost) break;
    }
    hover = -1; update();
  }

  function update() {
    const e = +eps.value, m = +min.value;
    result = dbscan(map.points, e, m);
    const kept = result.group.filter((g) => g !== -1).length, gone = map.points.length - kept;
    epsOut.textContent = `${e.toFixed(1)} km`;
    minOut.textContent = m;
    read.innerHTML = `<b>${result.count}</b> ${result.count === 1 ? 'group' : 'groups'} found. Kept <b>${kept}</b> detections, removed <b>${gone}</b>. Fires caught: <b>${caught()} of 3</b>.`;
    draw();
  }

  function draw() {
    const w = canvas.clientWidth, h = Math.round(w * H / W), dpr = Math.min(devicePixelRatio || 1, 2);
    if (!w) return;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); }
    scale = w / W;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);

    // 2 km grid
    ctx.strokeStyle = 'rgba(255,255,255,0.05)'; ctx.lineWidth = 1; ctx.beginPath();
    for (let x = 2; x < W; x += 2) { ctx.moveTo(x * scale, 0); ctx.lineTo(x * scale, h); }
    for (let y = 2; y < H; y += 2) { ctx.moveTo(0, y * scale); ctx.lineTo(w, y * scale); }
    ctx.stroke();

    // The reach around every detection in a group shows the shape DBSCAN found
    ctx.fillStyle = '#2a160d';
    map.points.forEach((p, i) => { if (result.group[i] !== -1) { ctx.beginPath(); ctx.arc(p.x * scale, p.y * scale, Math.min(+eps.value / 2, 1) * scale, 0, 7); ctx.fill(); } });

    // The real fires
    ctx.font = '500 12px "Schibsted Grotesk", sans-serif'; ctx.textAlign = 'center';
    map.fires.forEach((f) => {
      ctx.setLineDash([4, 5]); ctx.strokeStyle = 'rgba(255,255,255,0.4)';
      ctx.beginPath(); ctx.ellipse(f.x * scale, f.y * scale, (f.rx + 0.3) * scale, (f.ry + 0.3) * scale, 0, 0, 7); ctx.stroke();
      ctx.setLineDash([]); ctx.fillStyle = '#ece9e2';
      ctx.fillText(f.name, f.x * scale, (f.y + f.ry + 0.3) * scale + 17);
    });

    const r = Math.max(3, Math.min(5, w / 150));
    map.points.forEach((p, i) => {
      ctx.beginPath(); ctx.arc(p.x * scale, p.y * scale, r, 0, 7);
      if (result.group[i] !== -1) { ctx.fillStyle = '#ff7a2b'; ctx.fill(); }
      else { ctx.strokeStyle = '#a9aeb8'; ctx.lineWidth = 1.5; ctx.stroke(); }
    });

    if (hover !== -1) {
      const p = map.points[hover], n = result.near[hover].length, text = `${n} within reach`;
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
      ctx.beginPath(); ctx.arc(p.x * scale, p.y * scale, +eps.value * scale, 0, 7); ctx.stroke();
      ctx.font = '600 13px "Schibsted Grotesk", sans-serif';
      const tw = ctx.measureText(text).width + 18;
      const tx = Math.max(tw / 2 + 6, Math.min(w - tw / 2 - 6, p.x * scale)), ty = Math.max(20, p.y * scale - 22);
      ctx.fillStyle = 'rgba(6,7,10,0.92)'; ctx.beginPath(); ctx.roundRect(tx - tw / 2, ty - 13, tw, 25, 12); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.fillText(text, tx, ty + 4);
    }
  }

  const point = (ev) => {
    const b = canvas.getBoundingClientRect(), x = (ev.clientX - b.left) / scale, y = (ev.clientY - b.top) / scale;
    let best = -1, d = 0.7;
    map.points.forEach((p, i) => { const k = Math.hypot(p.x - x, p.y - y); if (k < d) { d = k; best = i; } });
    if (best !== hover) { hover = best; draw(); }
  };
  canvas.addEventListener('pointermove', point);
  canvas.addEventListener('pointerdown', point);
  canvas.addEventListener('pointerleave', (ev) => { if (ev.pointerType === 'mouse') { hover = -1; draw(); } });
  eps.addEventListener('input', update);
  min.addEventListener('input', update);
  reset.addEventListener('click', () => { eps.value = FINAL.eps; min.value = FINAL.min; update(); });
  fresh.addEventListener('click', newMap);
  new ResizeObserver(draw).observe(canvas);
  newMap();
}
