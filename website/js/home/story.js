// story.js: the opening scroll story. One continuous camera move, from the whole Earth to the Dixie Fire.
// Everything on screen is real: NASA FIRMS detections, USGS elevation, CAL FIRE outlines.

import * as THREE from 'three';
import { loadFires } from '../lib.js';
import { onScroll, ramp, hold, clamp, lerp, reduce } from './scroll.js';
import { loadSeason, toLatLon, dateOf, REAL } from './season.js';

const KM = 1 / 6371, FOV = 30, RAD = Math.PI / 180;
const AREA = [-900, 1000, -800, 850], CLOSE = [-205, 65, 275, 470];      // must match tools/export_season.py
const DIXIE = [-76, 366], DIXIE_START = 42, DIXIE_END = 146;
const MAX_H = 4.4 * KM;                                                   // white in the elevation images

const dir = (lat, lon, out = new THREE.Vector3()) => out.set(Math.cos(lat) * Math.sin(lon), Math.sin(lat), Math.cos(lat) * Math.cos(lon));

// ---------------------------------------------------------------- shaders
const EARTH_FRAG = /* glsl */`
  uniform sampler2D uDay, uNight; uniform vec3 uSun; uniform float uDim;
  varying vec2 vUv; varying vec3 vN, vView;
  void main(){
    vec3 day = pow(texture2D(uDay, vUv).rgb, vec3(2.2));
    float grey = dot(day, vec3(.3, .59, .11));
    float sun = smoothstep(-.18, .9, dot(vN, uSun));
    vec3 col = mix(vec3(grey), day, .55) * (.05 + 1.15 * sun);
    col += pow(texture2D(uNight, vUv).rgb, vec3(2.2)) * vec3(1., .82, .6) * .5 * (1. - sun);
    float rim = pow(1. - max(dot(vN, vView), 0.), 3.2);
    col += vec3(.26, .42, .72) * rim * (.06 + .6 * sun);
    gl_FragColor = vec4(pow(col * uDim, vec3(1. / 2.2)), 1.);
  }`;
const EARTH_VERT = /* glsl */`
  varying vec2 vUv; varying vec3 vN, vView;
  void main(){ vUv = uv; vec4 w = modelMatrix * vec4(position, 1.); vN = normalize(w.xyz); vView = normalize(cameraPosition - w.xyz); gl_Position = projectionMatrix * viewMatrix * w; }`;
const LAND_VERT = /* glsl */`
  uniform sampler2D uHeight; uniform float uTall, uSink; uniform vec4 uHole;
  attribute vec2 km; varying vec2 vUv; varying float vNear;
  void main(){
    vUv = uv;
    float h = texture2D(uHeight, uv).r * ${MAX_H.toFixed(8)} * uTall;
    vec2 a = smoothstep(uHole.xz, uHole.xz + 14., km) * (1. - smoothstep(uHole.yw - 14., uHole.yw, km));
    h -= uSink * a.x * a.y * ${(1.5 * KM).toFixed(8)};
    vec4 mv = modelViewMatrix * vec4(position * (1.0002 + h), 1.);
    vNear = -mv.z; gl_Position = projectionMatrix * mv;
  }`;
const LAND_FRAG = /* glsl */`
  uniform sampler2D uMap; uniform float uShow, uEdge, uHaze;
  varying vec2 vUv; varying float vNear;
  void main(){
    float e = min(min(vUv.x, 1. - vUv.x), min(vUv.y, 1. - vUv.y));
    float v = texture2D(uMap, vUv).r;
    v = pow(v * 1.55, 1.12);
    vec3 col = vec3(v) * vec3(.98, .98, 1.04);
    col *= mix(1., exp(-max(vNear - uHaze, 0.) / (uHaze * 1.1)), step(uHaze, 1.));       // fades into the distance
    gl_FragColor = vec4(col, smoothstep(0., uEdge, e) * uShow);
  }`;

export function initStory({ section, canvas, onReady }) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  const ratio = Math.min(devicePixelRatio || 1, 2);
  renderer.setPixelRatio(ratio); renderer.setClearColor(0x000000, 1);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(FOV, 1, 0.01, 20);
  const loader = new THREE.TextureLoader();
  const texture = (url) => new Promise((ok, no) => loader.load(url, (t) => { t.anisotropy = 8; t.colorSpace = THREE.NoColorSpace; ok(t); }, undefined, no));

  // ---------------------------------------------------------------- Earth
  const sun = new THREE.Vector3();
  const earthU = { uDay: { value: null }, uNight: { value: null }, uSun: { value: sun }, uDim: { value: 1 } };
  const earth = new THREE.Mesh(new THREE.SphereGeometry(0.999, 200, 140), new THREE.ShaderMaterial({ uniforms: earthU, vertexShader: EARTH_VERT, fragmentShader: EARTH_FRAG }));
  earth.rotation.y = -Math.PI / 2;                                        // longitude 0 faces +z
  const airU = { uSun: { value: sun }, uShow: { value: 1 } };
  const air = new THREE.Mesh(new THREE.SphereGeometry(1.09, 120, 80), new THREE.ShaderMaterial({
    uniforms: airU, side: THREE.BackSide, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, vertexShader: EARTH_VERT,
    fragmentShader: /* glsl */`uniform vec3 uSun; uniform float uShow; varying vec3 vN, vView;
      void main(){ float d = max(-dot(vN, vView), 0.); float a = pow(smoothstep(0., .42, d), 6.); gl_FragColor = vec4(vec3(.34, .52, .86) * a * (.10 + .75 * smoothstep(-.3, .9, dot(vN, uSun))) * uShow, 1.); }`,
  }));
  scene.add(earth, air);

  // ---------------------------------------------------------------- points (both kinds share one shader)
  const POINT_VERT = /* glsl */`
    attribute vec4 info; attribute float rnd;       // height, day, power, flags
    uniform float uDay, uBlue, uLift, uTall, uPx, uMin, uShow, uIgnite, uWorld, uKm, uFresh, uClose;
    varying vec3 vCol; varying float vA, vAdd;
    void main(){
      float real = mod(info.w, 2.), kept = step(2., mod(info.w, 4.));
      float age = uDay - info.y;
      float gone = (1. - kept) * smoothstep(0., 1., clamp(uLift * 1.7 - rnd * .7, 0., 1.));
      float r = 1.0002 + info.x * uTall + (.12 + gone * gone * 210.) * ${KM.toFixed(8)};
      vec4 mv = modelViewMatrix * vec4(position * r, 1.);
      gl_Position = projectionMatrix * mv; gl_Position.z -= .0009 * gl_Position.w;
      float power = info.z / 255., fresh = exp(-max(age, 0.) / 2.2);
      float flash = uWorld * exp(-max(uIgnite * 1.25 - rnd, 0.) * 9.);
      vec3 ember = mix(vec3(.62, .17, .045), vec3(1., .47, .13), power);
      vec3 hot = mix(ember, vec3(1., .72, .34), fresh * uFresh * (.45 + .55 * power));
      float falseOne = (1. - real) * uBlue;
      vCol = mix(hot, vec3(.29, .60, 1.), falseOne);
      vAdd = mix(.86, 0., falseOne);
      vA = mix(mix(mix(.30, mix(.20, .085, uClose), uFresh), mix(.9, .42, uClose), fresh * uFresh), .95, falseOne) * mix(1., .62, uBlue * real);
      vA = mix(vA, .22 + .6 * power + flash, uWorld);
      vA *= (1. - gone) * uShow;
      float size = uKm * ${KM.toFixed(8)} * uPx / -mv.z;
      size = max(size, uMin * mix(1., 1.55, falseOne)) * (1. + .5 * fresh * uFresh + flash * 1.2 + (uWorld * power));
      gl_PointSize = min(size, 60.);
      if (age < 0. || vA < .004 || (uWorld > .5 && rnd > uIgnite * 1.25)) gl_Position = vec4(2., 2., 2., 1.);
    }`;
  const POINT_FRAG = /* glsl */`
    varying vec3 vCol; varying float vA, vAdd;
    void main(){ float d = length(gl_PointCoord - .5); float a = mix(smoothstep(.5, .36, d), smoothstep(.5, .05, d), step(.5, vAdd)) * vA; gl_FragColor = vec4(vCol * a, a * (1. - vAdd)); }`;
  const pointCloud = (n, attrs, u) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(attrs.position, 3));
    g.setAttribute('info', new THREE.BufferAttribute(attrs.info, 4));
    const r = new Float32Array(n); for (let i = 0; i < n; i++) r[i] = Math.random();
    g.setAttribute('rnd', new THREE.BufferAttribute(r, 1));
    const m = new THREE.Points(g, new THREE.ShaderMaterial({ uniforms: u, vertexShader: POINT_VERT, fragmentShader: POINT_FRAG, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor }));
    m.frustumCulled = false; scene.add(m); return m;
  };
  const uniforms = (o) => Object.fromEntries(Object.entries({ uDay: 999, uBlue: 0, uLift: 0, uTall: 1, uPx: 1, uMin: 1.6 * ratio, uShow: 1, uIgnite: 1, uWorld: 0, uKm: 1, uFresh: 0, uClose: 0, ...o }).map(([k, value]) => [k, { value }]));
  const worldU = uniforms({ uWorld: 1, uIgnite: 0, uKm: 9, uMin: 1.3 * ratio }), seasonU = uniforms({ uShow: 0, uKm: 0.75, uMin: 1.35 * ratio });

  // ---------------------------------------------------------------- land
  let landU, closeU, lineU, dixieU, season, state;
  function land(box, nx, ny, map, height, order) {
    const count = (nx + 1) * (ny + 1), pos = new Float32Array(count * 3), uv = new Float32Array(count * 2), km = new Float32Array(count * 2), index = [], v = new THREE.Vector3();
    for (let j = 0, k = 0; j <= ny; j++) for (let i = 0; i <= nx; i++, k++) {
      const x = lerp(box[0], box[1], i / nx), y = lerp(box[2], box[3], j / ny);
      dir(...toLatLon(x, y), v).toArray(pos, k * 3); uv.set([i / nx, j / ny], k * 2); km.set([x, y], k * 2);
      if (i < nx && j < ny) index.push(k, k + 1, k + nx + 1, k + 1, k + nx + 2, k + nx + 1);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setAttribute('km', new THREE.BufferAttribute(km, 2)); g.setIndex(index);
    const u = { uMap: { value: map }, uHeight: { value: height }, uTall: { value: 1 }, uShow: { value: 0 }, uEdge: { value: order === 1 ? 0.16 : 0.09 }, uSink: { value: 0 }, uHole: { value: new THREE.Vector4(...CLOSE) }, uHaze: { value: 9 } };
    const m = new THREE.Mesh(g, new THREE.ShaderMaterial({ uniforms: u, vertexShader: LAND_VERT, fragmentShader: LAND_FRAG, transparent: true }));
    m.renderOrder = order; m.frustumCulled = false; scene.add(m); return u;
  }
  /** Reads an elevation image so points and lines can sit on the ground. */
  function heights(tex, box) {
    const im = tex.image, cv = document.createElement('canvas'); cv.width = im.width; cv.height = im.height;
    const cx = cv.getContext('2d', { willReadFrequently: true }); cx.drawImage(im, 0, 0);
    const a = cx.getImageData(0, 0, im.width, im.height).data;
    return (x, y) => {
      const u = (x - box[0]) / (box[1] - box[0]), w = 1 - (y - box[2]) / (box[3] - box[2]);
      if (u < 0.01 || u > 0.99 || w < 0.01 || w > 0.99) return null;
      const fx = u * im.width - 0.5, fy = w * im.height - 0.5, i = fx | 0, j = fy | 0, s = fx - i, t = fy - j;
      const at = (c, r) => a[(Math.min(im.height - 1, r) * im.width + Math.min(im.width - 1, c)) * 4];
      return lerp(lerp(at(i, j), at(i + 1, j), s), lerp(at(i, j + 1), at(i + 1, j + 1), s), t) / 255 * MAX_H;
    };
  }
  function outline(rings, height, color) {
    const pts = [], v = new THREE.Vector3(), hs = [];
    for (const r of rings) for (let i = 0; i + 3 < r.length; i += 2) {
      const steps = Math.ceil(Math.hypot(r[i + 2] - r[i], r[i + 3] - r[i + 1]) / 12);
      for (let k = 0; k < steps; k++) for (const t of [k / steps, (k + 1) / steps]) { const x = lerp(r[i], r[i + 2], t), y = lerp(r[i + 1], r[i + 3], t); dir(...toLatLon(x, y), v); pts.push(v.x, v.y, v.z); hs.push(height(x, y)); }
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); g.setAttribute('h', new THREE.Float32BufferAttribute(hs, 1));
    const u = { uTall: { value: 1 }, uShow: { value: 0 }, uCol: { value: new THREE.Color(color) } };
    const m = new THREE.LineSegments(g, new THREE.ShaderMaterial({ uniforms: u, transparent: true, depthWrite: false,
      vertexShader: `attribute float h; uniform float uTall; void main(){ gl_Position = projectionMatrix * modelViewMatrix * vec4(position * (1.0002 + h * uTall + ${(0.15 * KM).toFixed(8)}), 1.); gl_Position.z -= .0009 * gl_Position.w; }`,
      fragmentShader: 'uniform vec3 uCol; uniform float uShow; void main(){ gl_FragColor = vec4(uCol, uShow); }' }));
    m.renderOrder = 3; m.frustumCulled = false; scene.add(m); return u;
  }

  async function loadEarth() {
    const [day, night, fires] = await Promise.all([texture('app/img/earth_day.jpg'), texture('app/img/earth_night.jpg'), loadFires('data/fires.pack')]);
    earthU.uDay.value = day; earthU.uNight.value = night;
    const position = new Float32Array(fires.n * 3), info = new Float32Array(fires.n * 4), v = new THREE.Vector3();
    for (let i = 0; i < fires.n; i++) {
      dir(fires.lat[i] / 100 * RAD, fires.lon[i] / 100 * RAD, v).toArray(position, i * 3);
      info[i * 4 + 2] = Math.min(255, Math.log2(1 + fires.frp[i] / 10) * 26); info[i * 4 + 3] = 3;
    }
    pointCloud(fires.n, { position, info }, worldU).renderOrder = 4;
  }
  async function loadLand() {
    const [relief, height, near, nearHeight, s] = await Promise.all([...['relief', 'height', 'dixie', 'dixie-height'].map((f) => texture(`data/season/${f}.jpg`)), loadSeason()]);
    landU = land(AREA, 240, 208, relief, height, 1); closeU = land(CLOSE, 420, 304, near, nearHeight, 2);
    const wide = heights(height, AREA), fine = heights(nearHeight, CLOSE), ground = (x, y) => fine(x, y) ?? wide(x, y) ?? 0;
    const position = new Float32Array(s.n * 3), info = new Float32Array(s.n * 4), v = new THREE.Vector3();
    for (let i = 0; i < s.n; i++) {
      dir(...toLatLon(s.x[i], s.y[i]), v).toArray(position, i * 3);
      info[i * 4] = ground(s.x[i], s.y[i]); info[i * 4 + 1] = s.day[i]; info[i * 4 + 2] = s.power[i]; info[i * 4 + 3] = s.flags[i] & 3;
    }
    pointCloud(s.n, { position, info }, seasonU).renderOrder = 4;
    lineU = outline(s.info.outline, ground, '#ffffff'); dixieU = outline(s.info.dixie, ground, '#ffffff');
    let total = 0; s.sum = s.info.daily.map((d) => (total += d));
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const r of s.info.outline) for (let i = 0; i < r.length; i += 2) { x0 = Math.min(x0, r[i]); x1 = Math.max(x1, r[i]); y0 = Math.min(y0, r[i + 1]); y1 = Math.max(y1, r[i + 1]); }
    state = { mid: toLatLon((x0 + x1) / 2, (y0 + y1) / 2), w: x1 - x0, h: y1 - y0 };
    season = s; drawBars(s.info.daily);
    makePath(); dirty = true;
  }

  // ---------------------------------------------------------------- the camera's path
  // Each stop: where to look (latitude, longitude), distance, tilt, heading, and how far to shift the picture so text has room.
  let path, W = 1, H = 1;
  function makePath() {
    W = canvas.clientWidth; H = canvas.clientHeight;
    const wide = W / H > 1.05, tan = Math.tan(FOV / 2 * RAD);
    const fit = (w, h) => Math.max(h, w / (W / H)) * KM / (2 * tan);
    const ca = state ? state.mid : [37.2 * RAD, -119.4 * RAD], caAlt = state ? fit(state.w * (wide ? 1.7 : 1.08), state.h * (wide ? 1.36 : 1.62)) : 0.36;
    const dx = toLatLon(...DIXIE), globe = wide ? 2.9 : 5.2, D = 215, side = wide ? -0.17 : 0, tight = wide ? -0.2 : 0, far = wide ? 1 : 1.5, up = wide ? 0.035 : 0.14;
    const k = [
      //  p,    lat,        lon,           alt,          tilt, heading, shift x, shift y
      [0.00, -30 * RAD, 20 * RAD, globe * (wide ? 0.62 : 0.8), 0, 0, 0, wide ? -0.78 : -0.56],
      [0.045, -27 * RAD, 14 * RAD, globe * (wide ? 0.62 : 0.8), 0, 0, 0, wide ? -0.78 : -0.56],
      [0.115, 6 * RAD, -18 * RAD, globe, 0, 0, side, up],
      [0.17, 14 * RAD, -46 * RAD, globe * 0.98, 0, 0, side, up],
      [0.235, 35 * RAD, -112 * RAD, globe * 0.42, 0, 0, side, up],
      [0.29, ca[0], ca[1], caAlt, 0, 0, side, up],
      [0.70, ca[0], ca[1], caAlt * 0.97, 0, 0, side, up],
      [0.755, dx[0], dx[1], 300 * KM * far, 30 * RAD, -16 * RAD, tight, up],
      [0.80, dx[0], dx[1], D * KM * far, 55 * RAD, -28 * RAD, tight, up],
      [0.97, dx[0], dx[1], D * 0.88 * KM * far, 58 * RAD, 24 * RAD, tight, up],
      [1.00, dx[0], dx[1], D * 0.87 * KM * far, 58 * RAD, 29 * RAD, tight, up],
    ];
    if (reduce) for (const s of k.slice(7)) { s[4] = 0; s[5] = 0; s[3] = 330 * KM; }
    path = channels(k.map((s) => s.map((v, i) => (i === 3 ? Math.log(v) : v))));
  }
  /** Smooth curve through the stops that never overshoots them (monotone cubic). */
  function channels(k) {
    const n = k.length, xs = k.map((s) => s[0]);
    const curves = k[0].slice(1).map((_, c) => {
      const y = k.map((s) => s[c + 1]), d = [], m = [];
      for (let i = 0; i < n - 1; i++) d[i] = (y[i + 1] - y[i]) / (xs[i + 1] - xs[i]);
      for (let i = 0; i < n; i++) {
        if (i === 0 || i === n - 1) m[i] = 0;
        else if (d[i - 1] * d[i] <= 0) m[i] = 0;
        else { const a = xs[i + 1] - xs[i], b = xs[i] - xs[i - 1], w1 = 2 * a + b, w2 = a + 2 * b; m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]); }
      }
      return { y, m };
    });
    return (p) => {
      let i = 0; while (i < n - 2 && p > xs[i + 1]) i++;
      const h = xs[i + 1] - xs[i], t = clamp((p - xs[i]) / h), t2 = t * t, t3 = t2 * t;
      return curves.map(({ y, m }) => (2 * t3 - 3 * t2 + 1) * y[i] + (t3 - 2 * t2 + t) * h * m[i] + (3 * t2 - 2 * t3) * y[i + 1] + (t3 - t2) * h * m[i + 1]);
    };
  }
  const up = new THREE.Vector3(), east = new THREE.Vector3(), north = new THREE.Vector3(), fwd = new THREE.Vector3(), aim = new THREE.Vector3();
  function moveCamera(p, drift) {
    let [lat, lon, alt, tilt, head, sx, sy] = path(p);
    alt = Math.exp(alt); lon += drift;
    dir(lat, lon, up); east.set(Math.cos(lon), 0, -Math.sin(lon)); north.crossVectors(up, east);
    fwd.copy(north).multiplyScalar(Math.cos(head)).addScaledVector(east, Math.sin(head));
    aim.copy(up).multiplyScalar(1 + (tilt > 0 ? 1.4 * KM : 0));
    camera.position.copy(aim).addScaledVector(up, Math.cos(tilt) * alt).addScaledVector(fwd, -Math.sin(tilt) * alt);
    camera.up.copy(fwd).multiplyScalar(Math.cos(tilt)).addScaledVector(up, Math.sin(tilt));
    camera.lookAt(aim);
    camera.near = alt * 0.12; camera.far = alt + 2.4; camera.aspect = W / H;
    camera.setViewOffset(W, H, sx * W, sy * H, W, H);
    // The sun sits up and to the left of the camera, so the Earth is lit along one side.
    sun.copy(up).multiplyScalar(0.28).addScaledVector(east, -0.72).addScaledVector(north, 0.62).normalize();
    return alt;
  }

  // ---------------------------------------------------------------- words, counters and the timeline
  const beats = [...section.querySelectorAll('[data-from]')].map((el) => ({ el, a: +el.dataset.from, b: +el.dataset.to, first: el.dataset.from === '0' }));
  const $ = (id) => section.querySelector(id);
  const hud = $('#hud'), hudDate = $('#hud-date'), hudCount = $('#hud-count'), hudWhat = $('#hud-what'), bars = $('#hud-bars'), cue = $('#cue');
  let barData;
  function drawBars(daily) {
    const top = Math.max(...daily);
    barData = `<svg viewBox="0 0 183 30" preserveAspectRatio="none" aria-hidden="true"><path class="all" d="${daily.map((d, i) => `M${i + 0.5} 30V${30 - Math.max(0.6, d / top * 29)}`).join('')}"/></svg>`;
    bars.innerHTML = `${barData}<div class="on">${barData}</div>`;
  }
  let hudShown = '';
  function words(p, day) {
    for (const { el, a, b, first } of beats) {
      const len = Math.min(0.022, (b - a) / 3), o = first ? 1 - ramp(p, b - len, b) : hold(p, a, a + len, b - len, b);
      if (o === 0) { if (el.style.visibility !== 'hidden') el.style.visibility = 'hidden'; continue; }
      const y = reduce ? 0 : p < (a + b) / 2 && !first ? (1 - o) * 44 : -(1 - o) * 44;
      el.style.visibility = 'visible'; el.style.opacity = o; el.style.transform = `translate3d(0,${y.toFixed(1)}px,0)`;
    }
    cue.style.opacity = 1 - ramp(p, 0.005, 0.03);
    const inDixie = p > 0.77, h = Math.max(hold(p, 0.31, 0.33, 0.525, 0.54), hold(p, 0.79, 0.805, 0.975, 0.99));
    hud.style.opacity = h; hud.style.visibility = h ? 'visible' : 'hidden';
    if (h && season) {
      const d = clamp(Math.floor(day), 0, 182), text = `${d}${inDixie}`;
      if (text !== hudShown) {
        hudShown = text; hudDate.textContent = `${dateOf(d)}, 2021`;
        hudCount.textContent = inDixie ? `Day ${d - DIXIE_START + 1}` : season.sum[d].toLocaleString('en-US');
        hudWhat.textContent = inDixie ? 'of the Dixie Fire' : 'detections so far';
        bars.lastElementChild.style.clipPath = `inset(0 ${(1 - (d + 1) / 183) * 100}% 0 0)`;
      }
    }
  }

  // ---------------------------------------------------------------- every frame
  let p = 0, dirty = true, ready = false, born = 0, visible = true;
  function render(now) {
    const t = (now - born) / 1000, ignite = reduce ? 1.3 : clamp((t - 0.35) / 3.4) * 1.3;
    const spin = reduce ? 0 : -t * 0.012 * (1 - ramp(p, 0.03, 0.16));
    const moving = ready && (p < 0.17 || ignite < 1.3);
    if (!dirty && !moving) return;
    dirty = false;
    const alt = moveCamera(p, ready ? spin : 0);
    const px = H * ratio / (2 * Math.tan(FOV / 2 * RAD));
    const near = ramp(p, 0.20, 0.27), dive = ramp(p, 0.72, 0.78);
    earthU.uDim.value = lerp(1, 0.3, near); airU.uShow.value = 1 - ramp(p, 0.22, 0.28);
    worldU.uIgnite.value = ignite; worldU.uPx.value = px; worldU.uShow.value = 1 - ramp(p, 0.21, 0.26);
    let day = 182;
    if (season) {
      day = p < 0.6 ? lerp(-1, 182, clamp((p - 0.325) / 0.2)) : p < 0.785 ? 182 : lerp(DIXIE_START, DIXIE_END, clamp((p - 0.80) / 0.155));
      // Between the two replays, the season fades out and the Dixie Fire starts from day one.
      const fade = p < 0.785 ? 1 - ramp(p, 0.755, 0.782) : ramp(p, 0.787, 0.80);
      const tall = lerp(1, 2.1, dive);
      seasonU.uDay.value = day; seasonU.uPx.value = px; seasonU.uTall.value = tall;
      seasonU.uShow.value = near * fade; seasonU.uFresh.value = p < 0.6 ? 1 - ramp(p, 0.52, 0.545) : ramp(p, 0.784, 0.786);
      seasonU.uBlue.value = ramp(p, 0.545, 0.57) * (1 - dive); seasonU.uLift.value = ramp(p, 0.625, 0.69);
      seasonU.uClose.value = dive; seasonU.uKm.value = lerp(0.75, 1.0, dive); seasonU.uMin.value = lerp(1.35, 1.6, dive) * ratio;
      landU.uShow.value = near; landU.uTall.value = tall; landU.uSink.value = dive; landU.uHaze.value = lerp(9, alt * 1.15, dive);
      closeU.uShow.value = ramp(p, 0.72, 0.75); closeU.uTall.value = tall; closeU.uHaze.value = landU.uHaze.value;
      lineU.uTall.value = tall; lineU.uShow.value = near * 0.34 * (1 - dive); dixieU.uTall.value = tall; dixieU.uShow.value = ramp(p, 0.78, 0.80) * 0.5;
    }
    words(p, day);
    renderer.render(scene, camera);
  }
  function resize() {
    if (!canvas.clientWidth) return;
    renderer.setSize(canvas.clientWidth, canvas.clientHeight, false); makePath(); dirty = true;
  }
  let raf = 0;
  const loop = (t) => { render(t); raf = visible ? requestAnimationFrame(loop) : 0; };
  new IntersectionObserver(([e]) => { visible = e.isIntersecting; if (visible && !raf) { dirty = true; raf = requestAnimationFrame(loop); } }).observe(section);
  new ResizeObserver(resize).observe(canvas);
  resize();
  onScroll(section, (v) => { p = v; dirty = true; }, { pinned: true, speed: 7 });

  return loadEarth().then(() => { ready = true; born = performance.now(); dirty = true; onReady?.(); return loadLand(); });
}
