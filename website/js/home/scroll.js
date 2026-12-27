// scroll.js: turns scrolling into smooth progress values from 0 to 1.
// The page scrolls normally. Only the animations glide a little behind it, which is what makes them feel smooth.

export const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
export const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a, b, t) => a + (b - a) * t;
export const ease = (t) => { t = clamp(t); return t * t * (3 - 2 * t); };
/** 0 before a, 1 after b, eased in between. */
export const ramp = (p, a, b) => ease((p - a) / (b - a));
/** Fades in from a to b, holds, then fades out from c to d. */
export const hold = (p, a, b, c, d) => Math.min(ramp(p, a, b), 1 - ramp(p, c, d));

const items = [];
let raf = 0, last = 0, vh = innerHeight;

function measure() {
  vh = innerHeight;
  for (const it of items) {
    const r = it.el.getBoundingClientRect();
    it.top = r.top + scrollY; it.height = r.height;
  }
  wake();
}

function target(it) {
  // Pinned sections run from when they fill the screen until they start to leave it.
  // Others run from entering at the bottom to leaving at the top.
  return it.pinned ? clamp((scrollY - it.top) / Math.max(1, it.height - vh)) : clamp((scrollY + vh - it.top) / (it.height + vh));
}

function frame(t) {
  const dt = Math.min(0.05, (t - last) / 1000); last = t;
  let busy = false;
  for (const it of items) {
    const goal = target(it), near = scrollY + vh * 1.5 > it.top && scrollY < it.top + it.height + vh * 0.5;
    let p = it.p;
    if (p === undefined || reduce || !near) p = goal;
    else { p += (goal - p) * (1 - Math.exp(-dt * it.speed)); if (Math.abs(goal - p) < 0.00004) p = goal; }
    if (p !== it.p) { it.p = p; it.fn(p); }
    if (p !== goal) busy = true;
  }
  raf = busy ? requestAnimationFrame(frame) : 0;
}
function wake() { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } }

/** Calls fn(progress) as `el` scrolls by. */
export function onScroll(el, fn, { pinned = false, speed = 9 } = {}) {
  items.push({ el, fn, pinned, speed });
  measure();
}

addEventListener('scroll', wake, { passive: true });
addEventListener('resize', measure);
addEventListener('load', measure);
new ResizeObserver(measure).observe(document.body);

/** Sizes a 2D canvas for sharp drawing and returns its context and CSS size. */
export function sharp(canvas) {
  const w = canvas.clientWidth, h = canvas.clientHeight, k = Math.min(devicePixelRatio || 1, 2);
  if (canvas.width !== Math.round(w * k) || canvas.height !== Math.round(h * k)) { canvas.width = Math.round(w * k); canvas.height = Math.round(h * k); }
  const c = canvas.getContext('2d');
  c.setTransform(k, 0, 0, k, 0, 0); c.clearRect(0, 0, w, h);
  return { c, w, h };
}
