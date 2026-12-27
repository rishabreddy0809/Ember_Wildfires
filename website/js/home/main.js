// main.js: starts the homepage. Each scene lives in its own file in js/home/.
import { hasWebGL } from '../lib.js';
import { onScroll, ramp, hold, clamp, lerp, reduce } from './scroll.js';
import { initSensors } from './sensors.js';
import { initDbscan } from './dbscan.js';
import { initForest } from './forest.js';
import { initFires } from './fires.js';

const $ = (s, el = document) => el.querySelector(s), $$ = (s, el = document) => [...el.querySelectorAll(s)];
const root = document.documentElement;

/* ---------- The opening story ---------- */
const start = () => root.classList.add('ready');
if (hasWebGL()) {
  import('./story.js').then(({ initStory }) => initStory({ section: $('#story'), canvas: $('#globe'), onReady: start }))
    .catch((e) => { console.error(e); root.classList.add('flat'); start(); });
} else { root.classList.add('flat'); start(); }
setTimeout(start, 5000);                       // never leave the headline hidden

/* ---------- Navigation: a thin bar that matches the section under it ---------- */
{
  const nav = $('#nav'), parts = $$('[data-theme]'), links = $$('nav a[href^="#"]', nav);
  const sections = links.map((a) => $(a.getAttribute('href')));
  const update = () => {
    const y = 24, now = parts.find((s) => { const r = s.getBoundingClientRect(); return r.top <= y && r.bottom > y; });
    nav.classList.toggle('scrolled', scrollY > 30); nav.classList.toggle('on-light', now?.dataset.theme === 'light');
    let k = -1; sections.forEach((s, i) => { if (s.getBoundingClientRect().top < innerHeight * 0.4) k = i; });
    links.forEach((a, i) => (i === k ? a.setAttribute('aria-current', 'true') : a.removeAttribute('aria-current')));
  };
  let due = 0; addEventListener('scroll', () => { due ||= requestAnimationFrame(() => { due = 0; update(); }); }, { passive: true }); update();
}

/* ---------- Things that rise into place ---------- */
{
  const io = new IntersectionObserver((es) => es.forEach((e) => { if (e.isIntersecting) { e.target.classList.add('in'); io.unobserve(e.target); } }), { threshold: 0.14, rootMargin: '0px 0px -6% 0px' });
  $$('.rise').forEach((el) => { const i = [...el.parentElement.children].filter((c) => c.classList.contains('rise')).indexOf(el); if (el.parentElement.matches('.trio')) el.style.transitionDelay = `${i * 110}ms`; io.observe(el); });
}

/* ---------- The sentence that lights up as you scroll ---------- */
for (const el of $$('.light-up')) {
  el.setAttribute('aria-label', el.textContent);
  el.innerHTML = el.textContent.split(' ').map((w) => `<span aria-hidden="true">${w}</span>`).join(' ');
  const words = $$('span', el);
  onScroll(el, (p) => words.forEach((w, i) => { w.style.opacity = lerp(0.16, 1, clamp((p - 0.22) / 0.36 * (words.length + 5) - i, 0, 5) / 5); }));
}

/** Shows one step of a pinned section at a time. `cuts` are where each step begins. */
function stepper(els, cuts) {
  return (p) => els.forEach((el, i) => {
    const a = cuts[i], b = cuts[i + 1] ?? 9, w = 0.028, o = i === 0 ? 1 - ramp(p, b - w, b) : hold(p, a, a + w, b - w, b);
    el.style.visibility = o ? 'visible' : 'hidden'; el.style.opacity = o;
    el.style.transform = reduce ? '' : `translate3d(0,${((p < a + w ? 1 : -1) * (1 - o) * 32).toFixed(1)}px,0)`;
  });
}
initSensors({ section: $('#sensors'), canvas: $('#sensors-canvas'), slider: $('#sensors-line'), steps: stepper($$('#sensors .step'), [0, 0.42]) }).catch(console.error);
initDbscan({ section: $('#methods'), canvas: $('#db-canvas'), steps: stepper($$('#methods .step'), [0, 0.19, 0.38, 0.64, 0.84]) }).catch(console.error);
initForest({ section: $('#forest'), canvas: $('#rf-canvas'), card: $('#rf-card'), verdict: $('#rf-verdict'), button: $('#rf-new'), steps: stepper($$('#forest .step'), [0, 0.36, 0.66]) });
initFires({ section: $('#fires'), canvas: $('#fires-canvas'), tip: $('#fires-tip'), steps: stepper($$('#fires .step'), [0, 0.28, 0.64]) }).catch(console.error);

/* ---------- The app: the window settles into place, then the picture changes ---------- */
{
  const screen = $('#screen'), shots = $$('img', screen), words = $$('.app-words p'), head = $('.app-head'), cuts = [0.2, 0.46, 0.72];
  // Unpack the big pictures before they're needed, so scrolling never waits for them
  const early = new IntersectionObserver(([e]) => { if (e.isIntersecting) { early.disconnect(); shots.forEach((im) => { im.loading = 'eager'; im.decode().catch(() => {}); }); } }, { rootMargin: '250% 0px' });
  early.observe($('#app'));
  onScroll($('#app'), (p) => {
    const s = ramp(p, 0, 0.18);
    screen.style.transform = reduce ? '' : `perspective(1800px) translate3d(0,${lerp(18, 0, s)}%,0) rotateX(${lerp(24, 0, s)}deg) scale(${lerp(0.84, 1, s)})`;
    head.style.opacity = ramp(p, 0, 0.06);
    shots.forEach((im, i) => { im.style.opacity = i === 0 ? 1 : ramp(p, cuts[i], cuts[i] + 0.07); });
    words.forEach((w, i) => { const a = i ? cuts[i] : 0.1, b = cuts[i + 1] ?? 9, o = hold(p, a, a + 0.05, b - 0.03, b); w.style.opacity = o; w.style.visibility = o ? 'visible' : 'hidden'; w.style.transform = `translate3d(0,${((1 - o) * (p < a + 0.05 ? 18 : -18)).toFixed(1)}px,0)`; });
  }, { pinned: true });
}

/* ---------- Links to a reference open the list first ---------- */
$$('a[href^="#ref-"]').forEach((a) => a.addEventListener('click', () => { $('#references').open = true; }));
