// season.js: loads the real 2021 season made by tools/export_season.py.

let job;
/** Every 2021 detection (km on the map, day of season, fire power, real?, kept by DBSCAN?, VIIRS?) plus fires and outlines. */
export function loadSeason() {
  job ??= (async () => {
    const [bytes, info] = await Promise.all([
      fetch('data/season/points.pack').then((r) => r.arrayBuffer()).then(async (b) => {
        const a = new Uint8Array(b);
        if (a[0] !== 0x1f || a[1] !== 0x8b) return a;       // the server already un-gzipped it
        return new Uint8Array(await new Response(new Blob([a]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
      }),
      fetch('data/season/season.json').then((r) => r.json()),
    ]);
    const n = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0, true);
    let at = 4;
    const byte = () => bytes.subarray(at, (at += n));
    const wide = (origin) => { const lo = byte(), hi = byte(), out = new Float32Array(n); for (let i = 0; i < n; i++) out[i] = origin + (lo[i] | (hi[i] << 8)) / 65535 * info.span; return out; };
    const x = wide(info.origin[0]), y = wide(info.origin[1]);
    const day = byte(), power = byte(), flags = byte();
    return { n, x, y, day, power, flags, info };
  })();
  return job;
}
export const REAL = 1, KEPT = 2, VIIRS = 4;

// The map projection used by the export (Albers, km), backwards.
const rad = Math.PI / 180, R = 6371;
const p1 = 34 * rad, p2 = 40.5 * rad, p0 = 37 * rad;
const n0 = (Math.sin(p1) + Math.sin(p2)) / 2, c0 = Math.cos(p1) ** 2 + 2 * n0 * Math.sin(p1), rho0 = R * Math.sqrt(c0 - 2 * n0 * Math.sin(p0)) / n0;
/** Map km to latitude and longitude in radians. */
export function toLatLon(x, y) {
  const rho = Math.hypot(x, rho0 - y);
  return [Math.asin((c0 - (rho * n0 / R) ** 2) / (2 * n0)), -120 * rad + Math.atan2(x, rho0 - y) / n0];
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
export function dateOf(day) {
  const d = new Date(Date.UTC(2021, 5, 1 + day));
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}`;
}
