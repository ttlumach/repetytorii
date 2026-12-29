// The look: a leafy branch above the title, and leaves falling when the tab changes.

// --- Drawing helpers ---

const NS = 'http://www.w3.org/2000/svg';
const f = (n) => Math.round(n * 10) / 10;
const pt = ([x, y]) => `${f(x)} ${f(y)}`;
const lerp = (a, b, k) => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k];
const cubic = (p, t) => [0, 1].map((i) => (1 - t) ** 3 * p[0][i] + 3 * (1 - t) ** 2 * t * p[1][i] + 3 * (1 - t) * t * t * p[2][i] + t ** 3 * p[3][i]);
const toUrl = (body, box, extra = '') => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="${NS}" viewBox="${box}" ${extra}>${body}</svg>`)}")`;
const at = (x, y, rotate, scale, body, attributes = '') => `<g transform="translate(${x} ${y}) rotate(${rotate}) scale(${scale})" ${attributes}>${body}</g>`;

// --- Monstera: a heart-shaped blade with slits running along the side veins. Base at 0,0, tip at 0,112. ---

const MARGIN = [[[0, 0], [8, -28], [54, -26], [57, 12]], [[57, 12], [60, 50], [26, 84], [0, 112]]];
const margin = (t, side) => {
  const [x, y] = t < .5 ? cubic(MARGIN[0], t * 2) : cubic(MARGIN[1], t * 2 - 1);
  return [x * side, y];
};
const midrib = (t, side) => { const [x, y] = margin(t, side); return [0, Math.max(3, y - Math.abs(x) * .5)]; };
const SLITS = { 1: [.4, .53, .645, .75, .85], [-1]: [.36, .49, .61, .72, .82] };

const SLIT_HALF = .022;

function monsteraSide(side) {
  let path = '';
  let start = 0;
  // Each lobe is rounded: its middle bulges out and its corners draw in.
  const lobe = (t, share) => {
    const isRound = !(start === 0 && share < .5) && !(t > .93 && share > .5);
    return isRound ? lerp(midrib(t, side), margin(t, side), .88 + .15 * Math.sin(Math.PI * share) ** .6) : margin(t, side);
  };
  for (const slit of [...SLITS[side], 1]) {
    const end = slit === 1 ? 1 : slit - SLIT_HALF;
    for (let step = 1; step <= 10; step += 1) path += `L${pt(lobe(start + (end - start) * step / 10, step / 10))}`;
    if (slit === 1) break;
    const deep = lerp(midrib(slit, side), margin(slit, side), .36);
    const waist = lerp(deep, margin(slit, side), .6);
    start = slit + SLIT_HALF;
    path += `Q${pt(waist)} ${pt(deep)}Q${pt(waist)} ${pt(lobe(start, 0))}`;
  }
  return path;
}

function monsteraHoles() {
  return [[.46, 1], [.59, 1], [.7, 1], [.43, -1], [.55, -1], [.665, -1]].map(([t, side]) => {
    const from = lerp(midrib(t, side), margin(t, side), .16);
    const to = lerp(midrib(t, side), margin(t, side), .32);
    const lift = [0, -3.4];
    const mid = lerp(from, to, .5);
    return `M${pt(from)}Q${pt([mid[0] + lift[0], mid[1] + lift[1]])} ${pt(to)}Q${pt([mid[0] - lift[0], mid[1] - lift[1] + 1])} ${pt(from)}Z`;
  }).join('');
}

const MONSTERA = `M0 0${monsteraSide(1)}ZM0 0${monsteraSide(-1)}Z${monsteraHoles()}`;

const PALETTES = {
  day: { light: '#a9d86a', mid: '#69b04d', deep: '#2f7d42', shade: '#1c5a35', vein: '#e4f5b4' },
  young: { light: '#d8ea7e', mid: '#a5cf55', deep: '#62a544', shade: '#3c7d3b', vein: '#f8fbd0' },
  night: { light: '#6fae78', mid: '#3d7f5b', deep: '#1f5743', shade: '#0d3330', vein: '#b7dcae' },
};

const bladeGradient = (id, c) => `<linearGradient id="${id}" x1="0" y1="0" x2="1" y2=".9"><stop offset="0" stop-color="${c.light}"/><stop offset=".48" stop-color="${c.mid}"/><stop offset="1" stop-color="${c.deep}"/></linearGradient>`;

function monstera(id, c) {
  const veins = [[.2, 1], [.34, 1], [.465, 1], [.588, 1], [.698, 1], [.8, 1], [.18, -1], [.3, -1], [.425, -1], [.55, -1], [.665, -1], [.77, -1]].map(([t, side]) => {
    const a = midrib(t, side);
    const b = lerp(a, margin(t, side), .9);
    return `M${pt(a)}Q${pt([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 3])} ${pt(b)}`;
  }).join('');
  return `<defs>${bladeGradient(id, c)}<clipPath id="${id}c"><path d="${MONSTERA}" clip-rule="evenodd"/></clipPath></defs>
    <path d="M0 4Q-3 -22 5 -44" fill="none" stroke="${c.deep}" stroke-width="3.4" stroke-linecap="round"/>
    <path d="${MONSTERA}" fill="url(#${id})" fill-rule="evenodd"/>
    <g clip-path="url(#${id}c)"><path d="M0 -40H70V120H0Z" fill="${c.shade}" opacity=".3"/>
    <path d="M-62 -10Q-50 -34 -18 -24Q-44 -6 -48 34Z" fill="#fff" opacity=".2"/>
    <path d="${veins}" fill="none" stroke="${c.vein}" stroke-width="1" opacity=".6"/></g>
    <path d="M0 0L0 108" stroke="${c.vein}" stroke-width="1.8" stroke-linecap="round" opacity=".85"/>`;
}

// --- Citrus leaf with a curved midrib. Base at 0,0, tip near 6,110. ---

function citrus(id, c) {
  const outline = 'M0 0C20 8 36 34 32 62C29 84 17 100 7 112C-8 101 -26 84 -30 58C-33 32 -19 9 0 0Z';
  const rib = 'M0 0C-5 34 -5 74 7 112';
  const veins = [14, 28, 42, 56, 70, 83].map((y, i) => `M${f(-2 - Math.sin(y / 35) * 2)} ${y}q14 3 ${27 - i * 2.2} ${15 + i}M${f(-2 - Math.sin(y / 35) * 2)} ${y + 4}q-13 2 ${-24 + i * 2.2} ${14 + i}`).join('');
  return `<defs>${bladeGradient(id, c)}<clipPath id="${id}c"><path d="${outline}"/></clipPath></defs>
    <path d="M0 2Q0 -10 5 -17" fill="none" stroke="${c.deep}" stroke-width="2.6" stroke-linecap="round"/>
    <path d="${outline}" fill="url(#${id})"/>
    <g clip-path="url(#${id}c)"><path d="M0 0C-5 34 -5 74 7 112H50V0Z" fill="${c.shade}" opacity=".32"/>
    <path d="M-28 58C-30 34 -20 14 -6 8C-18 26 -21 52 -17 82Z" fill="#fff" opacity=".24"/>
    <path d="${veins}" fill="none" stroke="${c.vein}" stroke-width=".9" opacity=".55"/></g>
    <path d="${rib}" fill="none" stroke="${c.vein}" stroke-width="1.7" stroke-linecap="round" opacity=".9"/>`;
}

// --- The branch ---

// Half-width of the blade along the midrib, t from stalk (0) to tip (1), blade length 1.
const TONES = 4;
const BEECH = { width: (t) => 0.27 * Math.sin(Math.PI * t ** 0.85) ** 0.85, bend: 0.06, veins: 6 };
const n = (value) => Math.round(value * 100) / 100;

// Markup of one leaf lying along the x axis, stalk at the origin.
function branchLeaf(length, tone, bendSign) {
  const { width, bend, veins } = BEECH;
  const spine = (t) => bend * bendSign * Math.sin(Math.PI * t);
  const along = (t, y) => `${n(t * length)} ${n(y * length)}`;
  const steps = 34;
  const ts = Array.from({ length: steps + 1 }, (_, i) => i / steps);
  const rib = ts.toReversed().map((t) => along(t, spine(t))).join('L');
  const half = (sign) => `M${ts.map((t) => along(t, spine(t) + sign * width(t))).join('L')}L${rib}z`;
  let lines = '';
  for (let i = 0; i < veins; i++) {
    const t = 0.1 + (i / veins) * 0.72;
    const end = Math.min(0.97, t + 0.15);
    for (const sign of [-1, 1]) {
      lines += `M${along(t, spine(t))}Q${along(t + 0.09, spine(t) + sign * width(end) * 0.35)} ${along(end, spine(end) + sign * width(end) * 0.82)}`;
    }
  }
  const stroke = Math.max(0.5, length * 0.016);
  const vein = `fill="none" stroke="var(--t${tone}v)" stroke-linecap="round"`;
  return `<path d="M${along(-0.17, -0.03 * bendSign)}Q${along(-0.08, 0)} 0 0" fill="none" stroke="var(--t${tone}d)" stroke-width="${n(stroke * 2)}" stroke-linecap="round"/>
    <path d="${half(-1)}" fill="url(#f1-${tone}-light)"/><path d="${half(1)}" fill="url(#f1-${tone}-dark)"/>
    <path d="${lines}" ${vein} stroke-width="${n(stroke * 0.7)}" opacity=".6"/>
    <path d="M${ts.slice(0, -1).map((t) => along(t, spine(t))).join('L')}" ${vein} stroke-width="${n(stroke * 1.3)}" opacity=".9"/>`;
}

const gradients = () => Array.from({ length: TONES }, (_, i) => i + 1).map((tone) =>
  [['light', 'a', 'b'], ['dark', 'c', 'd']].map(([side, from, to]) =>
    `<linearGradient id="f1-${tone}-${side}" x1="0" y1="0" x2=".7" y2="1"><stop style="stop-color:var(--t${tone}${from})"/><stop offset="1" style="stop-color:var(--t${tone}${to})"/></linearGradient>`).join('')).join('');

const MAIN = [[312, -14], [246, 22], [150, 4], [34, 24]];
const TWIG = [[262, 5], [236, 16], [232, 34], [226, 62]];
// [curve, position on it, angle, length, tone, shape bend]
const BRANCH_LEAVES = [
  [MAIN, 0.1, 100, 50, 4, 1], [MAIN, 0.3, 200, 34, 4, -1], [MAIN, 0.62, 205, 30, 4, 1],
  [TWIG, 0.42, 38, 40, 2, 1], [TWIG, 0.6, 150, 32, 4, -1], [TWIG, 0.8, 60, 36, 1, -1], [TWIG, 1, 102, 38, 3, 1],
  [MAIN, 0.2, 62, 46, 1, -1], [MAIN, 0.43, 142, 36, 2, -1], [MAIN, 0.55, 128, 30, 1, 1],
  [MAIN, 0.7, 148, 28, 2, 1], [MAIN, 0.82, 202, 26, 1, 1], [MAIN, 0.88, 146, 22, 3, -1], [MAIN, 1, 170, 28, 1, -1],
];

function branchMarkup() {
  const path = ([a, b, c, d]) => `M${a}C${b} ${c} ${d}`;
  const stem = (curve, width) => `<path d="${path(curve)}" stroke="var(--bark-dark)" stroke-width="${width}"/>
    <path d="${path(curve)}" stroke="var(--bark-light)" stroke-width="${width * 0.4}" transform="translate(0 ${-width * 0.2})"/>`;
  const leaves = BRANCH_LEAVES.map(([curve, t, angle, length, tone, bend]) => {
    const [x, y] = cubic(curve, t);
    const rad = (angle * Math.PI) / 180;
    const gap = length * 0.15;
    // Keep the lit half on top whichever way the leaf points.
    const flip = Math.cos(rad) < 0 ? ' scale(1 -1)' : '';
    return `<g transform="translate(${n(x + Math.cos(rad) * gap)} ${n(y + Math.sin(rad) * gap)}) rotate(${angle})${flip}">${branchLeaf(length, tone, bend)}</g>`;
  }).join('');
  return `<svg viewBox="0 0 300 150"><defs>${gradients()}</defs><g fill="none" stroke-linecap="round">${stem(TWIG, 2)}${stem(MAIN, 3.2)}</g>${leaves}</svg>`;
}

const BLUR = (id, amount) => `<filter id="${id}" x="-30%" y="-30%" width="160%" height="160%"><feGaussianBlur stdDeviation="${amount}"/></filter>`;

// Falling leaves: sharp ones far away, one blurred image per shape near the camera.
function sprites(isNight) {
  const main = isNight ? PALETTES.night : PALETTES.day;
  const young = isNight ? PALETTES.night : PALETTES.young;
  const soft = (body) => `<defs>${BLUR('soft', 5)}</defs><g filter="url(#soft)">${body}</g>`;
  return {
    sharp: [
      toUrl(citrus('a', main), '-40 -22 80 140'), toUrl(citrus('a', young), '-40 -22 80 140'),
      toUrl(monstera('a', main), '-66 -48 132 166'), toUrl(monstera('a', young), '-66 -48 132 166'),
    ],
    soft: [toUrl(soft(monstera('a', main)), '-86 -68 172 206'), toUrl(soft(citrus('a', young)), '-60 -42 120 180')],
  };
}

// --- Motion ---

const LEAVES = { tab: { near: 4, far: 13 }, view: { near: 0, far: 6 } };
const MAX_LEAVES = 28;
const LEAVE_MS = 110;
const ENTER_MS = 300;
const MAX_ANIMATED_BLOCKS = 14;
const EASE_OUT = 'cubic-bezier(.2,.7,.2,1)';
const random = (min, max) => min + Math.random() * (max - min);
const isNight = () => matchMedia('(prefers-color-scheme: dark)').matches;

const images = {};
let stage;
let running = null;

function layer(className, parent = document.body) {
  const element = document.createElement('div');
  element.className = className;
  element.setAttribute('aria-hidden', 'true');
  parent.append(element);
  return element;
}

function playAndRemove(element, keyframes, options) {
  const animation = element.animate(keyframes, { fill: 'both', ...options });
  animation.onfinish = () => element.remove();
  return animation;
}

function dropLeaf(isNear, index, count, kind, direction, origin) {
  const width = innerWidth;
  const height = innerHeight;
  const set = images[isNight() ? 'night' : 'day'][isNear ? 'soft' : 'sharp'];
  const leaf = layer('fx-leaf', stage);
  const size = isNear ? random(190, 270) : random(28, 54);
  leaf.style.width = `${size}px`;
  leaf.style.height = `${size * 1.25}px`;
  leaf.style.backgroundImage = set[isNear ? index % set.length : Math.floor(Math.random() * set.length)];
  // Near leaves keep to the sides, so the middle of the page stays readable.
  const side = index % 2 ? 1 : -1;
  const startX = isNear ? width / 2 + side * random(.42, .6) * width - size / 2
    : kind === 'tab' ? ((index + Math.random()) / count) * width - size / 2 : origin.x + random(-.3, .3) * width;
  const startY = isNear ? -size * 1.3 - random(0, .25) * height : kind === 'tab' ? random(-.12, .3) * height : origin.y + random(-10, 20);
  const fall = isNear ? height + size * 2.8 : random(.42, .72) * height * (kind === 'tab' ? 1 : .55);
  const drift = direction * random(.1, .3) * width * (isNear ? .7 : 1);
  const sway = isNear ? random(12, 26) : random(14, 34);
  const phase = random(0, Math.PI * 2);
  const swings = random(.8, 1.5) * Math.PI * 2;
  const turn = random(-180, 180);
  const tiltRange = isNear ? 30 : 56;
  const peak = isNear ? .52 : random(.86, 1);
  const keyframes = Array.from({ length: 13 }, (_, step) => {
    const t = step / 12;
    const x = startX + drift * t + Math.sin(phase + swings * t) * sway;
    const y = startY + fall * (t * .8 + t * t * .2) + Math.cos(2 * (phase + swings * t)) * sway * .18;
    const rotation = turn + Math.cos(phase + swings * t) * (isNear ? 16 : 34) + t * 50 * direction;
    const tilt = Math.sin(phase + swings * t) * tiltRange;
    const fade = isNear ? 1 : Math.min(1, t * 9, (1 - t) * 3.5);
    return { opacity: f(peak * fade * 10) / 10, transform: `translate3d(${f(x)}px,${f(y)}px,0) perspective(600px) rotate(${f(rotation)}deg) rotateX(${f(tilt)}deg) rotateY(${f(tilt * .6)}deg)` };
  });
  playAndRemove(leaf, keyframes, {
    duration: isNear ? random(900, 1200) : random(1250, 1750) * (kind === 'tab' ? 1 : .8), delay: isNear ? index * 50 : random(0, 220), easing: 'linear',
  });
}

function sweepBeam(kind, direction) {
  const beam = layer(`fx-beam fx-beam-${kind}`, stage);
  const x = (share) => `translate3d(${f(share * direction * innerWidth)}px,0,0) rotate(${direction * 16}deg)`;
  return playAndRemove(beam, [
    { transform: x(-1.25), opacity: .4 }, { transform: x(-.1), opacity: 1, offset: .42 }, { transform: x(1.35), opacity: 0 },
  ], { duration: kind === 'tab' ? 600 : 480, easing: 'cubic-bezier(.3,.3,.4,1)' });
}

const blocks = (kind) => (kind === 'tab' ? [document.querySelector('#screen'), document.querySelector('#title')]
  : [...document.querySelectorAll('#screen > :not(.segments)')].slice(0, MAX_ANIMATED_BLOCKS));

// Slides the highlight from the old button to the new one.
function slideHighlight(kind, from) {
  const active = document.querySelector(kind === 'tab' ? '#tabs [aria-current]' : '.segments [data-action="view"][aria-pressed="true"]');
  const previous = active && [...active.parentElement.children].find((button) => button.dataset.id === from);
  if (!previous) return;
  const shift = previous.getBoundingClientRect().left - active.getBoundingClientRect().left;
  active.animate([{ transform: `translateX(${f(shift)}px)` }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.3,1.25,.5,1)', pseudoElement: '::before' });
  active.querySelector('svg')?.animate([{ transform: 'translateY(3px) scale(.86)' }, { transform: 'none' }], { duration: 420, easing: 'cubic-bezier(.3,1.6,.5,1)' });
}

function stopRunning() {
  if (!running) return;
  clearTimeout(running.timer);
  running.animations.forEach((animation) => animation.cancel());
  running.beam.effect.target.remove();
  running = null;
}

export function transition({ kind, from, direction, swap, origin }) {
  stopRunning();
  const { near, far } = LEAVES[kind];
  while (stage.childElementCount > MAX_LEAVES - near - far) stage.firstElementChild.remove();
  for (let i = 0; i < far; i += 1) dropLeaf(false, i, far, kind, direction, origin);
  for (let i = 0; i < near; i += 1) dropLeaf(true, i, near, kind, direction, origin);

  const [small, big] = kind === 'tab' ? ['scale(.985)', 'scale(1.018)'] : [`translateX(${-direction * 8}px)`, `translateX(${direction * 14}px)`];
  const play = (frames, options) => blocks(kind).map((element) => element.animate(frames, options));
  running = { beam: sweepBeam(kind, direction), animations: play([{ opacity: 1, transform: 'none' }, { opacity: 0, transform: small }], { duration: LEAVE_MS, easing: 'ease-in', fill: 'forwards' }) };
  running.timer = setTimeout(() => {
    running.animations.forEach((animation) => animation.cancel());
    swap();
    running.animations = play([{ opacity: 0, transform: big }, { opacity: 1, transform: 'none' }], { duration: ENTER_MS, easing: EASE_OUT });
    slideHighlight(kind, from);
  }, LEAVE_MS);
}

// --- Setup ---

export function initTheme() {
  images.day = sprites(false);
  images.night = sprites(true);
  const holder = layer('branch');
  holder.innerHTML = branchMarkup();
  document.querySelector('header').before(holder);
  stage = layer('fx-stage');
  // Fetches and decodes the leaf images before the first tap needs them.
  for (const image of [...images.day.sharp, ...images.day.soft, ...images.night.sharp, ...images.night.soft]) new Image().src = image.slice(5, -2);
}
