// ground.js: small helpers for the flat maps (sensors, DBSCAN and the fires).

/** Loads a picture and unpacks it, so the first draw doesn't stutter. */
export async function picture(url) { const im = new Image(); im.src = url; await im.decode(); return im; }

/** Draws a map picture. `box` is its west, east, south and north edge in km; `v` is { k: pixels per km, x, y: where km (0, 0) lands }. */
export function drawGround(c, im, box, v, alpha = 1) {
  if (!im || alpha <= 0) return;
  c.globalAlpha = alpha;
  c.drawImage(im, v.x + box[0] * v.k, v.y - box[3] * v.k, (box[1] - box[0]) * v.k, (box[3] - box[2]) * v.k);
  c.globalAlpha = 1;
}

/** The part of the screen that text doesn't cover. */
export const isTall = (w, h) => w < 760 || w < h * 1.05;
export function room(w, h) {
  if (isTall(w, h)) return { x: w * 0.06, y: h * 0.1, w: w * 0.88, h: h * 0.46 };
  const left = Math.max(w * 0.4, Math.max(24, (w - 1120) / 2) + Math.min(400, w * 0.31) + 44);      // just past the words (.side-words)
  return { x: left, y: h * 0.12, w: w * 0.955 - left, h: h * 0.78 };
}

/** A soft round glow to stamp many times. */
export function glow(rgb, stops) {
  const s = document.createElement('canvas'); s.width = s.height = 64;
  const c = s.getContext('2d'), g = c.createRadialGradient(32, 32, 0, 32, 32, 32);
  for (const [at, a] of stops) g.addColorStop(at, `rgba(${rgb},${a})`);
  c.fillStyle = g; c.fillRect(0, 0, 64, 64);
  return s;
}
/** A glowing ember: a small bright center inside a soft colored halo. `stops` are [where, 'r,g,b', opacity]. */
export function ember(stops) {
  const s = document.createElement('canvas'); s.width = s.height = 128;
  const c = s.getContext('2d'), g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [at, rgb, a] of stops) g.addColorStop(at, `rgba(${rgb},${a})`);
  c.fillStyle = g; c.fillRect(0, 0, 128, 128);
  return s;
}
export const FONT = 'system-ui, -apple-system, "SF Pro Text", "Helvetica Neue", sans-serif';
